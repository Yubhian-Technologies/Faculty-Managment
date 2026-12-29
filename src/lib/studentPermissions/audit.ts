import type { Firestore, Transaction } from "firebase-admin/firestore";
import type { PermissionPayload } from "./types";

// The permission audit log: who changed what, when, with the values before and after.
//
//   colleges/{collegeId}/permissionAudit/{auditId}
//
// IMMUTABLE by construction: this module is the only writer and offers `create` only - there is no update or delete
// function, `create()` refuses an existing id, and the Firestore rules give clients no access to the collection (a
// collection without a rule is closed to them). Entries are never edited to "fix" history; a correction is a new entry.

export type PermissionAuditAction =
  | "EDITED" | "RETURNED" | "RESUBMITTED" | "DOCUMENTS_ADDED"
  | "REVOKED" | "HIERARCHY_CHANGED"
  | "PROOF_SUBMITTED" | "PROOF_VERIFIED" | "PROOF_RETURNED" | "PROOF_REJECTED";

export interface FieldChange { from: unknown; to: unknown }

export interface PermissionAuditEntry {
  id: string;
  requestId: string;
  action: PermissionAuditAction;
  at: string; // ISO
  actorUid: string;
  actorName: string;
  actorRoles: string[];
  remark?: string;
  /** Field-by-field before / after (only what changed). */
  changes?: Record<string, FieldChange>;
  /** Extra facts that belong to the action, e.g. the keep / remove choice on a revoke. */
  meta?: Record<string, unknown>;
}

export const AUDIT_COLLECTION = "permissionAudit";
const col = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection(AUDIT_COLLECTION);

/** The payload fields an edit can change, and so the ones the trail compares. */
const TRACKED: (keyof PermissionPayload)[] = [
  "title", "description", "venue", "otherCategory", "eventLocation", "guideName", "fromDate", "toDate", "periods", "periodsByDate", "coverageDates", "proof",
];

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What changed between two payloads, field by field. Empty when nothing did. */
export function diffPayload(before: Partial<PermissionPayload>, after: Partial<PermissionPayload>): Record<string, FieldChange> {
  const out: Record<string, FieldChange> = {};
  for (const k of TRACKED) {
    if (!same(before[k], after[k])) out[k] = { from: before[k] ?? null, to: after[k] ?? null };
  }
  return out;
}

type NewEntry = Omit<PermissionAuditEntry, "id" | "at"> & { at?: string };

/**
 * Appends one entry INSIDE the transaction that changes the request, so the change and its trail commit together or not
 * at all - a request can never be edited without the line that says who did it.
 */
export function appendPermissionAuditInTx(tx: Transaction, db: Firestore, collegeId: string, entry: NewEntry): PermissionAuditEntry {
  const ref = col(db, collegeId).doc();
  const full: PermissionAuditEntry = JSON.parse(JSON.stringify({ ...entry, id: ref.id, at: entry.at ?? new Date().toISOString() }));
  tx.create(ref, full);
  return full;
}

/** Appends one entry. Never throws into the workflow that called it: a request that was changed must not fail because its log line did. */
export async function appendPermissionAudit(
  db: Firestore, collegeId: string, entry: Omit<PermissionAuditEntry, "id" | "at"> & { at?: string }
): Promise<PermissionAuditEntry | null> {
  const ref = col(db, collegeId).doc();
  const full: PermissionAuditEntry = JSON.parse(JSON.stringify({ ...entry, id: ref.id, at: entry.at ?? new Date().toISOString() }));
  try {
    await ref.create(full);
    return full;
  } catch (err) {
    console.error("[permission-audit] could not record", entry.action, entry.requestId, err);
    return null;
  }
}

/** One request's trail, newest first, a page at a time. One equality query + order, no in-memory work. */
export async function listPermissionAudit(db: Firestore, collegeId: string, requestId: string, opts?: { limit?: number; before?: string }) {
  const limit = Math.min(opts?.limit ?? 50, 100);
  let q = col(db, collegeId).where("requestId", "==", requestId).orderBy("at", "desc");
  if (opts?.before) q = q.startAfter(opts.before);
  const docs = (await q.limit(limit + 1).get()).docs.map((d) => d.data() as PermissionAuditEntry);
  const items = docs.slice(0, limit);
  return { items, nextBefore: docs.length > limit ? items[items.length - 1].at : null };
}
