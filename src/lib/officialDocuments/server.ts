// Official documents: persistence + the approval flow. Firestore only; the routes own authentication.

import { postOnlyHolderUids } from "@/lib/roles/leadershipPosts";
import { seatTitleOf } from "@/lib/roles/seatRoles";
import type { RoleSeat } from "@/types/roleSeats";
import type { Firestore } from "firebase-admin/firestore";
import { ROLE_LABELS, type UserRole } from "@/types/core";
import { kindName, type DocumentHistoryEntry, type OfficialDocument, type RecipientSpec } from "@/types/officialDocument";
import { batchNotify, notifyRole, notify } from "@/lib/notify";
import {
  DocumentInputError, canDo, changedFields, cleanDocumentInput, emptyRecipients, nextStatus, recipientLabels, submitProblems,
  type CleanedDocument, type DocumentAction,
} from "./rules";
import { personMatches, resolveRecipients } from "./recipients";
import { AUTHOR_LABELS, authorRoleOf, authorRoleOfDocument, isAuthorOf, isSenderOf } from "./roles";
import { forgetStudentNotices } from "@/lib/studentNotices/server";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { exitedFacultyUidsOrNone } from "@/lib/auth/readOnlyFacultyLookup";

export class DocumentError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) { super(message); }
}

const col = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("officialDocuments");
export const roleLabel = (r: string) => ROLE_LABELS[r as UserRole] ?? r;

/** `held` = every role the person holds (decides what they may do with a document). */
export interface Actor { uid: string; name: string; held?: string[]; /** An HOD's own departments (what their documents are written for). */ departments?: string[] }

const entry = (actor: Actor, action: DocumentHistoryEntry["action"], remarks?: string): DocumentHistoryEntry => ({
  at: new Date().toISOString(), byUid: actor.uid, byName: actor.name, action, ...(remarks ? { remarks } : {}),
});

/** The active people holding a College Leadership role in this college now (by role or by seat), leaving out anyone who has resigned or retired. */
export async function senderHolders(db: Firestore, collegeId: string, role: string): Promise<string[]> {
  const users = db.collection("colleges").doc(collegeId).collection("users");
  const [a, b, exited] = await Promise.all([
    users.where("role", "==", role).limit(10).get(), users.where("seatRoles", "array-contains", role).limit(10).get(), exitedFacultyUidsOrNone(db, collegeId),
  ]);
  // "Principal" as a sender is the Principal, not a leadership post holder (who would be signed as Principal).
  const skip = role === "PRINCIPAL" ? await postOnlyHolderUids(db, collegeId) : new Set<string>();
  const names = new Set<string>();
  for (const d of [...a.docs, ...b.docs]) {
    // A resigned / retired person's login is read-only: they could never approve, so they are not offered as a sender.
    const u = d.data() as { name?: string; isActive?: boolean };
    if (u.isActive !== false && u.name && !exited.has(d.id) && !skip.has(d.id)) names.add(String(u.name).trim());
  }
  return Array.from(names);
}

/** The active holders of the seats that carry one leadership post (Vice Chancellor, Pro Vice Chancellor, Registrar, or the plain
 *  Principal / Vice Principal seat), grouped by post. Seats made before the posts moved to PRINCIPAL are still VICE_PRINCIPAL seats. */
export async function senderPostHolders(db: Firestore, collegeId: string): Promise<{ role: string; post: string; names: string[] }[]> {
  const [snap, exited] = await Promise.all([
    db.collection("colleges").doc(collegeId).collection("roleSeats").where("role", "in", ["PRINCIPAL", "VICE_PRINCIPAL"]).get(), exitedFacultyUidsOrNone(db, collegeId),
  ]);
  const groups = new Map<string, { role: string; post: string; names: Set<string> }>();
  for (const d of snap.docs) {
    const s = d.data() as RoleSeat;
    const post = seatTitleOf(s.role, s.label);
    if (s.isActive === false || !post) continue;
    const g = groups.get(`${s.role}|${post}`) ?? { role: s.role, post, names: new Set<string>() };
    if (s.holderUid && s.holderName && !exited.has(s.holderUid)) g.names.add(String(s.holderName).trim());
    groups.set(`${s.role}|${post}`, g);
  }
  return Array.from(groups.values()).map((g) => ({ role: g.role, post: g.post, names: Array.from(g.names) }));
}

/** Who holds the sender role now - for one leadership post when `post` is given (and is not just the role's own name). */
export async function senderHoldersFor(db: Firestore, collegeId: string, role: string, post?: string): Promise<string[]> {
  if (!post || (role !== "PRINCIPAL" && role !== "VICE_PRINCIPAL")) return senderHolders(db, collegeId, role);
  return (await senderPostHolders(db, collegeId)).find((g) => g.role === role && g.post === post)?.names ?? [];
}

/** The printed designation of a sender: the post when there is one, else the role's name. */
export const senderDesignation = (role: string, post?: string) => post || roleLabel(role);

/** A document may only be sent by a role somebody holds here; the signature is then that person (the designation is the role's own). */
async function applySender(db: Firestore, collegeId: string, clean: CleanedDocument): Promise<void> {
  if (!clean.senderRole) return; // an unfinished draft; sending it for approval requires one
  const holders = await senderHoldersFor(db, collegeId, clean.senderRole, clean.senderPost);
  if (!holders.length) throw new DocumentError(`No one holds the ${senderDesignation(clean.senderRole, clean.senderPost)} role in this college. Choose another sender.`, 400, "NO_SENDER_HOLDER");
  clean.signatory = {
    name: holders.includes(clean.signatory.name) ? clean.signatory.name : holders.length === 1 ? holders[0] : "",
    designation: senderDesignation(clean.senderRole, clean.senderPost),
  };
}

/** Where the author side works from: the College Office's own page, the Exam Cell's, or the HOD's. */
export const authorPageOf = (doc: { authorRole?: string }) =>
  authorRoleOfDocument(doc) === "EXAM_CELL" ? "/exam-cell/official-documents" : authorRoleOfDocument(doc) === "HOD" ? "/hod/circulars" : authorRoleOfDocument(doc) === "LIBRARY" ? "/library/circulars" : "/principal/circulars";

/** An HOD writes for their own department: staff and students they address are limited to it (none chosen = all of it). */
function limitToDepartments(spec: RecipientSpec, own: readonly string[]): RecipientSpec {
  const fit = (chosen: string[], what: string) => {
    if (chosen.length === 0) return [...own];
    const outside = chosen.filter((d) => !own.includes(d));
    if (outside.length) throw new DocumentError(`An HOD can address only their own department. Remove ${outside.join(", ")} from ${what}.`, 400, "OUTSIDE_DEPARTMENT");
    return chosen;
  };
  return {
    ...spec,
    staff: spec.staff.kind === "NONE" ? spec.staff : { ...spec.staff, departments: fit(spec.staff.departments, "the staff you address") },
    students: spec.students.enabled ? { ...spec.students, departments: fit(spec.students.departments, "the students you address") } : spec.students,
  };
}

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
    ...d, id, blocks: Array.isArray(raw.blocks) ? d.blocks : [],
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

// Lists carry the fields a row needs, never the content (blocks, letter, history): a person's list can hold hundreds of documents,
// and the page fetches one document in full only when it is opened.
const LIST_FIELDS = [
  "collegeId", "kind", "kindLabel", "authorRole", "authorDepartment", "senderRole", "senderPost", "status", "title", "source", "refNo", "date", "signatory", "to", "copyTo",
  "toLabels", "copyToLabels", "version", "createdBy", "createdByName", "decidedBy", "decidedByName", "decidedAt", "decisionRemarks",
  "withdrawnReason", "publishedAt", "publishedByName", "recipientCount", "createdAt", "updatedAt", "copyOf", "senderEdit",
];

// Every published document of a college, kept 60 s per server instance (it is what every inbox is filtered from) and
// forgotten at once when this instance publishes or withdraws one.
const PUBLISHED_TTL_MS = 60_000;
const publishedCache = new Map<string, { at: number; docs: OfficialDocument[] }>();
export const forgetPublished = (collegeId: string) => { publishedCache.delete(collegeId); };

async function publishedList(db: Firestore, collegeId: string): Promise<OfficialDocument[]> {
  const hit = publishedCache.get(collegeId);
  if (hit && Date.now() - hit.at < PUBLISHED_TTL_MS) return hit.docs;
  // No limit and no ordering in the query (an ordering needs a composite index): all of them, newest first here.
  const snap = await col(db, collegeId).where("status", "==", "PUBLISHED").select(...LIST_FIELDS).get();
  const docs = snap.docs.map((d) => shape(d.id, d.data() as Record<string, unknown>))
    .sort((x, y) => String(y.publishedAt ?? y.createdAt ?? "").localeCompare(String(x.publishedAt ?? x.createdAt ?? "")));
  publishedCache.set(collegeId, { at: Date.now(), docs });
  return docs;
}

export async function listDocuments(db: Firestore, collegeId: string, opts: { status?: string; limit?: number } = {}): Promise<OfficialDocument[]> {
  const max = Math.min(opts.limit ?? 100, 200);
  if (opts.status === "PUBLISHED") return (await publishedList(db, collegeId)).slice(0, max);
  // A status filter together with an ordering would need a composite index, so a filtered list is sorted here instead.
  if (opts.status) {
    const snap = await col(db, collegeId).where("status", "==", opts.status).select(...LIST_FIELDS).limit(500).get();
    return snap.docs.map((d) => shape(d.id, d.data() as Record<string, unknown>))
      .sort((x, y) => String(y.createdAt ?? "").localeCompare(String(x.createdAt ?? ""))).slice(0, max);
  }
  const snap = await col(db, collegeId).orderBy("createdAt", "desc").select(...LIST_FIELDS).limit(max).get();
  return snap.docs.map((d) => shape(d.id, d.data() as Record<string, unknown>));
}

export async function createDocument(db: Firestore, collegeId: string, actor: Actor, raw: unknown): Promise<OfficialDocument> {
  const clean = cleanDocumentInput(raw);
  await applySender(db, collegeId, clean);
  // A corrected copy remembers the document it replaces (it must exist and be a published or withdrawn one).
  let copyOf: { id: string; refNo: string } | null = null;
  const srcId = typeof (raw as { copyOf?: unknown })?.copyOf === "string" ? String((raw as { copyOf: string }).copyOf).slice(0, 80) : "";
  if (srcId) {
    const src = await col(db, collegeId).doc(srcId).get();
    const s = src.data() as OfficialDocument | undefined;
    if (!s || (s.status !== "PUBLISHED" && s.status !== "WITHDRAWN")) throw new DocumentError("Only a published or withdrawn document can be copied for correction.", 400, "BAD_COPY");
    copyOf = { id: src.id, refNo: s.refNo };
  }
  const held = actor.held ?? [];
  const side = authorRoleOf(held);
  if (!side) throw new DocumentError("You do not have access to write documents.", 403, "NOT_ALLOWED");
  const authorDepartment = side === "HOD" ? actor.departments?.[0] : undefined;
  if (side === "HOD") {
    if (!authorDepartment) throw new DocumentError("Your department isn't recorded yet. Contact the College Office.", 400, "NO_DEPARTMENT");
    clean.to = limitToDepartments(clean.to, actor.departments ?? []);
    clean.copyTo = limitToDepartments(clean.copyTo, actor.departments ?? []);
  }
  const code = await departmentCoder(db, collegeId);
  const ref = col(db, collegeId).doc();
  const now = new Date();
  const doc = {
    collegeId, authorRole: side, ...(authorDepartment ? { authorDepartment } : {}), kind: clean.kind, senderRole: clean.senderRole, ...(clean.senderPost ? { senderPost: clean.senderPost } : {}), ...(clean.kindLabel ? { kindLabel: clean.kindLabel } : {}), status: "DRAFT", title: clean.title, refNo: clean.refNo, source: clean.source, date: clean.date, blocks: clean.blocks,
    ...(clean.letter ? { letter: clean.letter } : {}),
    signatory: clean.signatory, to: clean.to, copyTo: clean.copyTo, ...labelsFor(clean, code),
    version: 1, createdBy: actor.uid, createdByName: actor.name, ...(copyOf ? { copyOf: copyOf.id } : {}),
    history: [entry(actor, "CREATED", copyOf ? `Corrected copy of ${copyOf.refNo || "an earlier document"}` : undefined)], createdAt: now, updatedAt: now,
  };
  await ref.set(doc);
  await writeAuditLogSafe(db, collegeId, { action: "DOCUMENT_CREATED", performedBy: actor.uid, performedByName: actor.name, targetId: ref.id, details: { kind: clean.kind, title: clean.title, senderRole: clean.senderRole, ...(copyOf ? { copyOf: copyOf.id } : {}) } });
  return shape(ref.id, doc as unknown as Record<string, unknown>);
}

export async function updateDocument(db: Firestore, collegeId: string, id: string, actor: Actor, raw: unknown, expectedVersion: number): Promise<OfficialDocument> {
  const clean = cleanDocumentInput(raw);
  const code = await departmentCoder(db, collegeId);
  const ref = col(db, collegeId).doc(id);
  // Whoever edits, a changed sender must be a role somebody holds (a sender editing keeps the saved sender, set below).
  const holdersOk = clean.senderRole ? await senderHoldersFor(db, collegeId, clean.senderRole, clean.senderPost) : [];
  const out = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new DocumentError("Document not found. It may have been deleted.", 404);
    const cur = snap.data() as OfficialDocument;
    const held = actor.held ?? [];
    // While it waits for approval only its sender may change it (the office is told what changed); before that, the office.
    const asSender = cur.status === "PENDING_APPROVAL";
    if (asSender ? !isSenderOf(cur, held) : !isAuthorOf(cur, held, actor.departments)) {
      throw new DocumentError(asSender ? "Only the sender can change a document that is waiting for approval." : `Only the ${AUTHOR_LABELS[authorRoleOfDocument(cur)]} that wrote this document can edit it.`, 403, "NOT_ALLOWED");
    }
    if (!asSender && authorRoleOfDocument(cur) === "HOD") {
      clean.to = limitToDepartments(clean.to, actor.departments ?? []);
      clean.copyTo = limitToDepartments(clean.copyTo, actor.departments ?? []);
    }
    if (!asSender && !canDo(cur.status, "EDIT")) throw new DocumentError("Only a draft, a returned document, or one waiting for its sender's approval can be edited.", 409, "NOT_EDITABLE");
    if (cur.version !== expectedVersion) throw new DocumentError("This document was changed by someone else. Reload it and try again.", 409, "STALE");
    // The kind of a document never changes after it is created (its fields and numbering depend on it).
    if (clean.kind !== cur.kind) throw new DocumentError("The document type cannot be changed. Create a new document instead.", 400);
    if (!asSender && clean.senderRole) {
      if (!holdersOk.length) throw new DocumentError(`No one holds the ${senderDesignation(clean.senderRole, clean.senderPost)} role in this college. Choose another sender.`, 400, "NO_SENDER_HOLDER");
      clean.signatory = { name: holdersOk.includes(clean.signatory.name) ? clean.signatory.name : holdersOk.length === 1 ? holdersOk[0] : "", designation: senderDesignation(clean.senderRole, clean.senderPost) };
    }
    if (asSender) {
      clean.senderRole = cur.senderRole ?? clean.senderRole; clean.senderPost = cur.senderPost ?? ""; clean.signatory = cur.signatory;
    }
    const changes = asSender ? changedFields(cur, clean) : [];
    if (asSender && changes.length === 0) return { before: cur, changes, asSender, doc: shape(id, snap.data() as Record<string, unknown>) };
    const next = {
      senderRole: clean.senderRole, senderPost: clean.senderPost,
      ...(asSender ? { senderEdit: { at: new Date(), byName: actor.name, changes } } : {}),
      ...(cur.kind === "OTHER" ? { kindLabel: clean.kindLabel ?? "" } : {}),
      title: clean.title, refNo: clean.refNo, source: clean.source, date: clean.date, blocks: clean.blocks, signatory: clean.signatory, to: clean.to, copyTo: clean.copyTo, ...labelsFor(clean, code),
      ...(clean.letter ? { letter: clean.letter } : {}),
      version: cur.version + 1, updatedAt: new Date(),
      history: [...(cur.history ?? []), entry(actor, "EDITED", asSender ? `Sender changed: ${changes.join(", ")}` : undefined)].slice(-100),
    };
    tx.update(ref, next);
    return { before: cur, changes, asSender, doc: shape(id, { ...(snap.data() as Record<string, unknown>), ...next }) };
  });
  if (out.asSender && out.changes.length) {
    await writeAuditLogSafe(db, collegeId, { action: "DOCUMENT_EDITED_BY_SENDER", performedBy: actor.uid, performedByName: actor.name, targetId: id, details: { title: out.doc.title, changed: out.changes } });
    try { await notify(db, collegeId, out.before.createdBy, "DOCUMENT_EDITED", "Sender Changed a Document", `${actor.name} changed ${out.changes.join(", ")} in "${out.doc.title}".`, "/principal/circulars"); } catch (err) { console.error("[officialDocuments] notify", err); }
  }
  return out.doc;
}

export async function deleteDocument(db: Firestore, collegeId: string, id: string, actor?: Actor): Promise<void> {
  const ref = col(db, collegeId).doc(id);
  let gone: OfficialDocument | null = null;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const cur = snap.data() as OfficialDocument;
    if (actor && !isAuthorOf(cur, actor.held ?? [], actor.departments)) throw new DocumentError("You do not have access to do this with the document.", 403, "NOT_ALLOWED");
    if (!canDo(cur.status, "DELETE")) throw new DocumentError("Only a draft or a returned document can be deleted.", 409, "NOT_DELETABLE");
    tx.delete(ref);
    gone = cur;
  });
  const g = gone as OfficialDocument | null;
  if (g && actor) await writeAuditLogSafe(db, collegeId, { action: "DOCUMENT_DELETED", performedBy: actor.uid, performedByName: actor.name, targetId: id, details: { kind: g.kind, title: g.title, status: g.status } });
}

/** `version` = the version the person was looking at: approving or returning is refused if the document has changed since. */
export interface TransitionOptions { remarks?: string; version?: number }

export async function transition(
  db: Firestore, collegeId: string, id: string, action: DocumentAction, actor: Actor, opts: TransitionOptions = {},
): Promise<OfficialDocument> {
  const ref = col(db, collegeId).doc(id);
  const remarks = (opts.remarks ?? "").trim().slice(0, 500);
  if (action === "RETURN" && remarks.length < 3) throw new DocumentError("Enter the reason for returning the document.", 400);
  if (action === "WITHDRAW" && remarks.length < 3) throw new DocumentError("Enter the reason for withdrawing the document.", 400);
  if ((action === "APPROVE" || action === "RETURN") && !Number.isInteger(opts.version)) throw new DocumentError("Reload the document and review it before deciding.", 400, "VERSION_NEEDED");

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new DocumentError("Document not found. It may have been deleted.", 404);
    const cur = snap.data() as OfficialDocument;
    if (!canDo(cur.status, action)) throw new DocumentError("This action is not available for the document's current status.", 409, "BAD_STATUS");
    // Approving or returning is the sender's; publishing is the sender's or the office's; the rest is the office's.
    const held = actor.held ?? [];
    const office = isAuthorOf(cur, held, actor.departments), sender = isSenderOf(cur, held);
    const takeBackApproved = action === "WITHDRAW_FROM_APPROVAL" && cur.status === "APPROVED"; // the office or the sender may call an approved document back
    if (!(action === "APPROVE" || action === "RETURN" ? sender : action === "PUBLISH" || takeBackApproved ? office || sender : office)) {
      throw new DocumentError(action === "APPROVE" || action === "RETURN" ? "Only the sender of this document can approve or return it." : "You do not have access to do this with the document.", 403, "NOT_ALLOWED");
    }
    // What the person saw must be what is acted on: a document changed since they opened it has to be reviewed again.
    if (opts.version !== undefined && cur.version !== opts.version) throw new DocumentError("This document was changed after you opened it. It has been reloaded; review it and try again.", 409, "STALE");
    const status = nextStatus(action)!;
    const now = new Date();
    const patch: Record<string, unknown> = {
      status, version: cur.version + 1, updatedAt: now,
      history: [...(cur.history ?? []), entry(actor, action === "SUBMIT" ? "SUBMITTED" : action === "WITHDRAW_FROM_APPROVAL" ? "WITHDRAWN_FROM_APPROVAL" : action === "APPROVE" ? "APPROVED" : action === "RETURN" ? "RETURNED" : action === "PUBLISH" ? "PUBLISHED" : "WITHDRAWN", remarks || undefined)].slice(-100),
    };
    if (action === "SUBMIT") {
      // The sender must still be somebody: the person holding the role may have left since the draft was saved.
      if (cur.senderRole && !(await senderHoldersFor(db, collegeId, cur.senderRole, cur.senderPost)).length) throw new DocumentError(`No one holds the ${senderDesignation(cur.senderRole, cur.senderPost)} role in this college now. Open the document and choose another sender.`, 400, "NO_SENDER_HOLDER");
      const problems = submitProblems(cleanDocumentInput({ ...cur, title: cur.title || "x" }));
      if (problems.length) throw new DocumentError(problems.join(" "), 400, "INCOMPLETE");
      patch.decidedBy = null; patch.decidedByName = null; patch.decidedAt = null; patch.decisionRemarks = ""; patch.senderEdit = null;
    }
    if (action === "APPROVE" || action === "RETURN") {
      patch.decidedBy = actor.uid; patch.decidedByName = actor.name; patch.decidedAt = now; patch.decisionRemarks = remarks;
    }
    if (action === "WITHDRAW_FROM_APPROVAL") { patch.decidedBy = null; patch.decidedByName = null; patch.decidedAt = null; patch.decisionRemarks = ""; }
    if (action === "WITHDRAW") patch.withdrawnReason = remarks;
    if (action === "PUBLISH") {
      if (!cur.refNo) throw new DocumentError("Enter the Ref. No. before publishing.", 400, "NO_REF");
      patch.publishedAt = now; patch.publishedByName = actor.name;
    }
    tx.update(ref, patch);
    return { before: cur, after: shape(id, { ...(snap.data() as Record<string, unknown>), ...patch }) };
  });

  if (action === "PUBLISH" || action === "WITHDRAW") { forgetPublished(collegeId); forgetStudentNotices(collegeId); }
  await writeAuditLogSafe(db, collegeId, {
    action: `DOCUMENT_${action === "WITHDRAW_FROM_APPROVAL" ? (result.before.status === "APPROVED" ? "TAKEN_BACK_FOR_CHANGES" : "TAKEN_BACK_TO_DRAFT") : action === "SUBMIT" ? "SUBMITTED" : action === "APPROVE" ? "APPROVED" : action === "RETURN" ? "RETURNED" : action === "PUBLISH" ? "PUBLISHED" : "WITHDRAWN"}`,
    performedBy: actor.uid, performedByName: actor.name, targetId: id,
    details: { title: result.after.title, kind: result.after.kind, refNo: result.after.refNo, senderRole: result.after.senderRole, from: result.before.status, to: result.after.status, ...(remarks ? { remarks } : {}) },
  });
  // Notifications are best effort and never undo the change.
  try { await afterTransition(db, collegeId, action, result.before, result.after, actor, remarks); } catch (err) { console.error("[officialDocuments] notify", err); }
  return result.after;
}

async function afterTransition(db: Firestore, collegeId: string, action: DocumentAction, before: OfficialDocument, after: OfficialDocument, actor: Actor, remarks: string) {
  // Where the author side works (the College Office, the Exam Cell or the HOD) and where the sender does.
  const link = authorPageOf(after);
  const side = AUTHOR_LABELS[authorRoleOfDocument(after)];
  // A sender such as a Warden has no Circulars page of their own: they work from /documents.
  const senderLink = ["PRINCIPAL", "VICE_PRINCIPAL", "DIRECTOR", "COLLEGE_ADMIN"].includes(after.senderRole ?? "PRINCIPAL") ? "/principal/circulars" : "/documents";
  if (action === "SUBMIT") {
    await notifyRole(db, collegeId, (after.senderRole ?? "PRINCIPAL") as UserRole, "DOCUMENT_SUBMITTED", "Document Waiting for Approval", `${actor.name} sent "${after.title}" for approval.`, senderLink);
  } else if (action === "WITHDRAW_FROM_APPROVAL" && before.status === "APPROVED") {
    // An approved document was called back for changes: tell the other side.
    if (isSenderOf(before, actor.held ?? []) && actor.uid !== before.createdBy) await notify(db, collegeId, before.createdBy, "DOCUMENT_RETURNED", "Approved Document Taken Back", `${actor.name} took "${after.title}" back for changes.`, link);
    else if (!isSenderOf(before, actor.held ?? [])) await notifyRole(db, collegeId, (after.senderRole ?? "PRINCIPAL") as UserRole, "DOCUMENT_RETURNED", "Approved Document Taken Back", `${actor.name} (${side}) took "${after.title}" back for changes.`, senderLink);
  } else if (action === "WITHDRAW") {
    // Recipients are told, with the reason, so they do not keep acting on it.
    const [to, copy] = await Promise.all([resolveRecipients(db, collegeId, after.to), resolveRecipients(db, collegeId, after.copyTo)]);
    const uids = Array.from(new Set([...to.uids, ...copy.uids])).filter((u) => u !== actor.uid);
    await batchNotify(db, collegeId, uids, "DOCUMENT_WITHDRAWN", "Document Withdrawn", `${kindName(after)} "${after.title}" (${after.refNo}) was withdrawn: ${remarks}`, "/documents");
  } else if (action === "APPROVE" || action === "RETURN") {
    await notify(db, collegeId, before.createdBy, action === "APPROVE" ? "DOCUMENT_APPROVED" : "DOCUMENT_RETURNED",
      action === "APPROVE" ? "Document Approved" : "Document Returned", action === "APPROVE" ? `"${after.title}" was approved. You can publish it now.` : `"${after.title}" was returned: ${remarks}`, link);
  } else if (action === "PUBLISH") {
    const [to, copy] = await Promise.all([resolveRecipients(db, collegeId, after.to), resolveRecipients(db, collegeId, after.copyTo)]);
    const uids = Array.from(new Set([...to.uids, ...copy.uids])).filter((u) => u !== actor.uid);
    await db.collection("colleges").doc(collegeId).collection("officialDocuments").doc(after.id).update({ recipientCount: uids.length });
    // Tell the other side who published it: the office when the sender did, the sender when the office did.
    if (isSenderOf(before, actor.held ?? []) && actor.uid !== before.createdBy) await notify(db, collegeId, before.createdBy, "DOCUMENT_PUBLISHED", "Document Published", `${actor.name} published "${after.title}".`, link);
    else if (!isSenderOf(before, actor.held ?? [])) await notifyRole(db, collegeId, (after.senderRole ?? "PRINCIPAL") as UserRole, "DOCUMENT_PUBLISHED", "Document Published", `${actor.name} (${side}) published "${after.title}".`, senderLink);
    // Students see it on their bell from the published list itself (lib/studentNotices), so no document is written for each of them.
    const staff = new Set([...to.uids.filter((u) => !to.studentUids.includes(u)), ...copy.uids.filter((u) => !copy.studentUids.includes(u))]);
    const bell = uids.filter((u) => staff.has(u));
    await batchNotify(db, collegeId, bell, "DOCUMENT_PUBLISHED", `${kindName(after)}: ${after.title}`, `${after.refNo} - ${after.signatory.designation || "Office"}`, `/documents/${after.id}`);
  }
}

// ─── Inbox: what the signed-in person may read ──────────────────────────────
export interface Viewer { uid: string; role: string; realRole?: string | null; roles?: string[]; /** An HOD's own departments. */ departments?: string[] }

const SEES_ALL = new Set(["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "COLLEGE_ADMIN"]);
export const seesAllDocuments = (v: Viewer) => [v.role, v.realRole ?? "", ...(v.roles ?? [])].some((r) => SEES_ALL.has(r));

export async function profileOf(db: Firestore, collegeId: string, v: Viewer) {
  const college = db.collection("colleges").doc(collegeId);
  if (v.role === "STUDENT") {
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
const viewerRoles = (v: Viewer) => [v.role, v.realRole ?? "", ...(v.roles ?? [])].filter(Boolean);

/** Documents sent by the roles this person holds (waiting, approved, published or withdrawn): their own page for a sender who has no other. */
export async function sentByMyRoles(db: Firestore, collegeId: string, senderRoles: string[]): Promise<OfficialDocument[]> {
  if (!senderRoles.length) return [];
  const out: OfficialDocument[] = [];
  for (let i = 0; i < senderRoles.length; i += 10) {
    const snap = await col(db, collegeId).where("senderRole", "in", senderRoles.slice(i, i + 10)).select(...LIST_FIELDS).limit(300).get();
    for (const d of snap.docs) { const x = shape(d.id, d.data() as Record<string, unknown>); if (x.status !== "DRAFT" && x.status !== "RETURNED") out.push(x); }
  }
  return out.sort((x, y) => String(y.createdAt ?? "").localeCompare(String(x.createdAt ?? "")));
}

/** What the Exam Cell or an HOD wrote (every status): their own page. The College Office, Principal and VP see all documents instead. */
export async function authoredBy(db: Firestore, collegeId: string, held: readonly string[], departments: readonly string[]): Promise<OfficialDocument[]> {
  const side = authorRoleOf(held);
  if (!side || side === "COLLEGE_OFFICE") return [];
  const q = col(db, collegeId).where("authorRole", "==", side);
  const snaps = side === "HOD"
    ? await Promise.all(Array.from({ length: Math.ceil(departments.length / 10) }, (_, i) => q.where("authorDepartment", "in", departments.slice(i * 10, i * 10 + 10)).select(...LIST_FIELDS).limit(300).get()))
    : [await q.select(...LIST_FIELDS).limit(300).get()];
  const out = snaps.flatMap((s) => s.docs.map((d) => shape(d.id, d.data() as Record<string, unknown>)));
  return out.sort((x, y) => String(y.createdAt ?? "").localeCompare(String(x.createdAt ?? "")));
}

export async function canRead(db: Firestore, collegeId: string, v: Viewer, doc: OfficialDocument): Promise<boolean> {
  if (seesAllDocuments(v)) return true;
  // The sender sees what waits for them and what they sent; a draft stays the office's.
  if (isAuthorOf(doc, viewerRoles(v), v.departments)) return true; // the author side sees its own documents in every status
  if (doc.status !== "PUBLISHED") return doc.createdBy === v.uid || (doc.status !== "DRAFT" && doc.status !== "RETURNED" && isSenderOf(doc, viewerRoles(v)));
  const p = await profileOf(db, collegeId, v);
  const roles = Array.from(new Set([v.role, ...(v.roles ?? [])]));
  return [doc.to, doc.copyTo].some((spec) => roles.some((role) =>
    personMatches(spec, { role, kind: p.kind, department: p.kind === "STAFF" ? p.department : undefined, student: p.kind === "STUDENT" ? (p.student as never) : undefined, supporting: p.kind === "STAFF" ? p.supporting : undefined })));
}

export async function inbox(db: Firestore, collegeId: string, v: Viewer, known?: Awaited<ReturnType<typeof profileOf>>): Promise<OfficialDocument[]> {
  const all = await publishedList(db, collegeId);
  if (seesAllDocuments(v)) return all.slice(0, 200);
  const p = known ?? await profileOf(db, collegeId, v);
  const roles = Array.from(new Set([v.role, ...(v.roles ?? [])]));
  // Filtered first, then cut: an old document addressed to this person is never pushed out by other people's newer ones.
  return all.filter((doc) => [doc.to, doc.copyTo].some((spec) => roles.some((role) =>
    personMatches(spec, { role, kind: p.kind, department: p.kind === "STAFF" ? p.department : undefined, student: p.kind === "STUDENT" ? (p.student as never) : undefined, supporting: p.kind === "STAFF" ? p.supporting : undefined })))).slice(0, 200);
}

export { DocumentInputError, emptyRecipients };
