// Official documents: persistence + the approval flow. Firestore only; the routes own authentication.

import type { Firestore } from "firebase-admin/firestore";
import { ROLE_LABELS, type UserRole } from "@/types/core";
import type { DocumentHistoryEntry, OfficialDocument } from "@/types/officialDocument";
import { batchNotify, notifyRole, notify } from "@/lib/notify";
import {
  DocumentInputError, canDo, cleanDocumentInput, emptyRecipients, nextStatus, recipientLabels, submitProblems,
  type CleanedDocument, type DocumentAction,
} from "./rules";
import { personMatches, resolveRecipients } from "./recipients";

export class DocumentError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) { super(message); }
}

const col = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("officialDocuments");
export const roleLabel = (r: string) => ROLE_LABELS[r as UserRole] ?? r;

export interface Actor { uid: string; name: string }

const entry = (actor: Actor, action: DocumentHistoryEntry["action"], remarks?: string): DocumentHistoryEntry => ({
  at: new Date().toISOString(), byUid: actor.uid, byName: actor.name, action, ...(remarks ? { remarks } : {}),
});

function labelsFor(d: CleanedDocument, code: (name: string) => string = (n) => n) {
  return { toLabels: recipientLabels(d.to, roleLabel, code), copyToLabels: recipientLabels(d.copyTo, roleLabel, code) };
}

/** Department name -> its short code (the college's own record); a department with no code prints its name. */
async function departmentCoder(db: Firestore, collegeId: string): Promise<(name: string) => string> {
  const snap = await db.collection("colleges").doc(collegeId).collection("departments").get();
  const codes = new Map<string, string>();
  for (const d of snap.docs) { const x = d.data() as { name?: string; code?: string }; if (x.name && x.code) codes.set(x.name.trim().toLowerCase(), String(x.code).trim()); }
  return (name) => codes.get(name.trim().toLowerCase()) || name;
}

const toIso = (v: unknown): string => {
  const t = (v as { toDate?: () => Date } | null | undefined)?.toDate?.();
  if (t) return t.toISOString();
  return v instanceof Date ? v.toISOString() : typeof v === "string" ? v : "";
};

/** Firestore Timestamps -> ISO strings so the API answers plain JSON. */
function shape(id: string, raw: Record<string, unknown>): OfficialDocument {
  const d = raw as unknown as OfficialDocument;
  return {
    ...d, id,
    createdAt: toIso(raw.createdAt), updatedAt: toIso(raw.updatedAt),
    decidedAt: raw.decidedAt ? toIso(raw.decidedAt) : null,
    publishedAt: raw.publishedAt ? toIso(raw.publishedAt) : null,
    history: (Array.isArray(raw.history) ? raw.history : []).map((h: DocumentHistoryEntry) => ({ ...h, at: toIso(h.at) })),
  };
}

export async function getDocument(db: Firestore, collegeId: string, id: string): Promise<OfficialDocument | null> {
  const snap = await col(db, collegeId).doc(id).get();
  return snap.exists ? shape(snap.id, snap.data() as Record<string, unknown>) : null;
}

export async function listDocuments(db: Firestore, collegeId: string, opts: { status?: string; limit?: number } = {}): Promise<OfficialDocument[]> {
  const max = Math.min(opts.limit ?? 100, 200);
  // A status filter together with an ordering would need a composite index, so a filtered list is sorted here instead.
  if (opts.status) {
    const snap = await col(db, collegeId).where("status", "==", opts.status).limit(500).get();
    return snap.docs.map((d) => shape(d.id, d.data() as Record<string, unknown>))
      .sort((x, y) => String(y.createdAt ?? "").localeCompare(String(x.createdAt ?? ""))).slice(0, max);
  }
  const snap = await col(db, collegeId).orderBy("createdAt", "desc").limit(max).get();
  return snap.docs.map((d) => shape(d.id, d.data() as Record<string, unknown>));
}

export async function createDocument(db: Firestore, collegeId: string, actor: Actor, raw: unknown): Promise<OfficialDocument> {
  const clean = cleanDocumentInput(raw);
  const code = await departmentCoder(db, collegeId);
  const ref = col(db, collegeId).doc();
  const now = new Date();
  const doc = {
    collegeId, kind: clean.kind, status: "DRAFT", title: clean.title, refNo: clean.refNo, date: clean.date, blocks: clean.blocks,
    ...(clean.letter ? { letter: clean.letter } : {}),
    signatory: clean.signatory, to: clean.to, copyTo: clean.copyTo, ...labelsFor(clean, code),
    version: 1, createdBy: actor.uid, createdByName: actor.name, history: [entry(actor, "CREATED")], createdAt: now, updatedAt: now,
  };
  await ref.set(doc);
  return shape(ref.id, doc as unknown as Record<string, unknown>);
}

export async function updateDocument(db: Firestore, collegeId: string, id: string, actor: Actor, raw: unknown, expectedVersion: number): Promise<OfficialDocument> {
  const clean = cleanDocumentInput(raw);
  const code = await departmentCoder(db, collegeId);
  const ref = col(db, collegeId).doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new DocumentError("Document not found. It may have been deleted.", 404);
    const cur = snap.data() as OfficialDocument;
    if (!canDo(cur.status, "EDIT")) throw new DocumentError("Only a draft or a returned document can be edited.", 409, "NOT_EDITABLE");
    if (cur.version !== expectedVersion) throw new DocumentError("This document was changed by someone else. Reload it and try again.", 409, "STALE");
    // The kind of a document never changes after it is created (its fields and numbering depend on it).
    if (clean.kind !== cur.kind) throw new DocumentError("The document type cannot be changed. Create a new document instead.", 400);
    const next = {
      title: clean.title, refNo: clean.refNo, date: clean.date, blocks: clean.blocks, signatory: clean.signatory, to: clean.to, copyTo: clean.copyTo, ...labelsFor(clean, code),
      ...(clean.letter ? { letter: clean.letter } : {}),
      version: cur.version + 1, updatedAt: new Date(),
      history: [...(cur.history ?? []), entry(actor, "EDITED")].slice(-40),
    };
    tx.update(ref, next);
    return shape(id, { ...(snap.data() as Record<string, unknown>), ...next });
  });
}

export async function deleteDocument(db: Firestore, collegeId: string, id: string): Promise<void> {
  const ref = col(db, collegeId).doc(id);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    if (!canDo((snap.data() as OfficialDocument).status, "DELETE")) throw new DocumentError("Only a draft or a returned document can be deleted.", 409, "NOT_DELETABLE");
    tx.delete(ref);
  });
}

export interface TransitionOptions { remarks?: string }

export async function transition(
  db: Firestore, collegeId: string, id: string, action: DocumentAction, actor: Actor, opts: TransitionOptions = {},
): Promise<OfficialDocument> {
  const ref = col(db, collegeId).doc(id);
  const remarks = (opts.remarks ?? "").trim().slice(0, 500);
  if (action === "RETURN" && remarks.length < 3) throw new DocumentError("Enter the reason for returning the document.", 400);

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new DocumentError("Document not found. It may have been deleted.", 404);
    const cur = snap.data() as OfficialDocument;
    if (!canDo(cur.status, action)) throw new DocumentError("This action is not available for the document's current status.", 409, "BAD_STATUS");
    const status = nextStatus(action)!;
    const now = new Date();
    const patch: Record<string, unknown> = {
      status, version: cur.version + 1, updatedAt: now,
      history: [...(cur.history ?? []), entry(actor, action === "SUBMIT" ? "SUBMITTED" : action === "WITHDRAW_FROM_APPROVAL" ? "WITHDRAWN_FROM_APPROVAL" : action === "APPROVE" ? "APPROVED" : action === "RETURN" ? "RETURNED" : action === "PUBLISH" ? "PUBLISHED" : "WITHDRAWN", remarks || undefined)].slice(-40),
    };
    if (action === "SUBMIT") {
      const problems = submitProblems(cleanDocumentInput({ ...cur, title: cur.title || "x" }));
      if (problems.length) throw new DocumentError(problems.join(" "), 400, "INCOMPLETE");
      patch.decidedBy = null; patch.decidedByName = null; patch.decidedAt = null; patch.decisionRemarks = "";
    }
    if (action === "APPROVE" || action === "RETURN") {
      patch.decidedBy = actor.uid; patch.decidedByName = actor.name; patch.decidedAt = now; patch.decisionRemarks = remarks;
    }
    if (action === "PUBLISH") {
      if (!cur.refNo) throw new DocumentError("Enter the Ref. No. before publishing.", 400, "NO_REF");
      patch.publishedAt = now; patch.publishedByName = actor.name;
    }
    tx.update(ref, patch);
    return { before: cur, after: shape(id, { ...(snap.data() as Record<string, unknown>), ...patch }) };
  });

  // Notifications are best effort and never undo the change.
  try { await afterTransition(db, collegeId, action, result.before, result.after, actor, remarks); } catch (err) { console.error("[officialDocuments] notify", err); }
  return result.after;
}

async function afterTransition(db: Firestore, collegeId: string, action: DocumentAction, before: OfficialDocument, after: OfficialDocument, actor: Actor, remarks: string) {
  const link = `/principal/circulars`;
  if (action === "SUBMIT") {
    await notifyRole(db, collegeId, "PRINCIPAL", "DOCUMENT_SUBMITTED", "Document Waiting for Approval", `${actor.name} sent "${after.title}" for approval.`, link);
  } else if (action === "APPROVE" || action === "RETURN") {
    await notify(db, collegeId, before.createdBy, action === "APPROVE" ? "DOCUMENT_APPROVED" : "DOCUMENT_RETURNED",
      action === "APPROVE" ? "Document Approved" : "Document Returned", action === "APPROVE" ? `"${after.title}" was approved. You can publish it now.` : `"${after.title}" was returned: ${remarks}`, link);
  } else if (action === "PUBLISH") {
    const [to, copy] = await Promise.all([resolveRecipients(db, collegeId, after.to), resolveRecipients(db, collegeId, after.copyTo)]);
    const uids = Array.from(new Set([...to.uids, ...copy.uids])).filter((u) => u !== actor.uid);
    await db.collection("colleges").doc(collegeId).collection("officialDocuments").doc(after.id).update({ recipientCount: uids.length });
    await batchNotify(db, collegeId, uids, "DOCUMENT_PUBLISHED", `${after.kind === "LETTER" ? "Letter" : after.kind === "NOTICE" ? "Notice" : "Circular"}: ${after.title}`, `${after.refNo} - ${after.signatory.designation || "Office"}`, `/documents/${after.id}`);
  }
}

// ─── Inbox: what the signed-in person may read ──────────────────────────────
export interface Viewer { uid: string; role: string; realRole?: string | null; roles?: string[] }

const SEES_ALL = new Set(["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "COLLEGE_ADMIN"]);
export const seesAllDocuments = (v: Viewer) => [v.role, v.realRole ?? "", ...(v.roles ?? [])].some((r) => SEES_ALL.has(r));

async function profileOf(db: Firestore, collegeId: string, v: Viewer) {
  const college = db.collection("colleges").doc(collegeId);
  if (v.role === "STUDENT" || v.role === "CLASS_LEADER") {
    const s = await college.collection("students").where("uid", "==", v.uid).limit(1).get();
    return { kind: "STUDENT" as const, student: s.docs[0]?.data() as Record<string, unknown> | undefined };
  }
  const [u, ss] = await Promise.all([
    college.collection("users").doc(v.uid).get(),
    college.collection("supportingStaff").where("userUid", "==", v.uid).limit(1).get(),
  ]);
  return {
    kind: "STAFF" as const,
    department: (u.data() as { department?: string } | undefined)?.department,
    supporting: ss.docs[0]?.data() as { staffCategory?: string; department?: string } | undefined,
  };
}

/** Whether this person may read this (published) document: addressed to them, or they are Principal / Office. */
export async function canRead(db: Firestore, collegeId: string, v: Viewer, doc: OfficialDocument): Promise<boolean> {
  if (seesAllDocuments(v)) return true;
  if (doc.status !== "PUBLISHED") return doc.createdBy === v.uid;
  const p = await profileOf(db, collegeId, v);
  const roles = Array.from(new Set([v.role, ...(v.roles ?? [])]));
  return [doc.to, doc.copyTo].some((spec) => roles.some((role) =>
    personMatches(spec, { role, kind: p.kind, department: p.kind === "STAFF" ? p.department : undefined, student: p.kind === "STUDENT" ? (p.student as never) : undefined, supporting: p.kind === "STAFF" ? p.supporting : undefined })));
}

export async function inbox(db: Firestore, collegeId: string, v: Viewer): Promise<OfficialDocument[]> {
  const docs = await listDocuments(db, collegeId, { status: "PUBLISHED", limit: 200 });
  if (seesAllDocuments(v)) return docs;
  const p = await profileOf(db, collegeId, v);
  const roles = Array.from(new Set([v.role, ...(v.roles ?? [])]));
  return docs.filter((doc) => [doc.to, doc.copyTo].some((spec) => roles.some((role) =>
    personMatches(spec, { role, kind: p.kind, department: p.kind === "STAFF" ? p.department : undefined, student: p.kind === "STUDENT" ? (p.student as never) : undefined, supporting: p.kind === "STAFF" ? p.supporting : undefined }))));
}

export { DocumentInputError, emptyRecipients };
