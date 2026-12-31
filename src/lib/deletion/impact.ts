import type { Firestore } from "firebase-admin/firestore";
import { deletionBlockers, type DeletionBlocker } from "@/lib/people/blockers";
import { studentDeletionBlockers } from "./studentRules";
import { ownLoginUid, type DeletionKind } from "./core";

// What a Permanent Deletion would touch, shown before it is confirmed. Read only: the delete itself decides again.

/** Records counted per batch of students. `kept` = the college's books, not erased with the student. */
const STUDENT_RELATED = [
  { collection: "studentDocuments", label: "Documents", kept: false },
  { collection: "certificateRequests", label: "Certificate requests", kept: false },
  { collection: "gatePasses", label: "Gate passes", kept: false },
  { collection: "payments", label: "Payments", kept: true },
  { collection: "examRegistrations", label: "Exam registrations", kept: true },
  { collection: "issuedCertificates", label: "Issued certificates", kept: true },
] as const;

export interface RelatedCount { label: string; count: number; kept: boolean }

export interface DeletionImpact {
  /** Why a record would not be deleted. */
  blocked: { id: string; name: string; reason: string }[];
  /** Of the records that can be deleted: logins that would be switched off, and linked logins left alone. */
  loginsOff: number;
  loginsKept: number;
  /** Students only; counts of nothing are left out. */
  related: RelatedCount[];
}

export function linkedReason(kind: DeletionKind, blockers: DeletionBlocker[]): string {
  const links = blockers.slice(0, 5).map((b) => [b.label, b.detail].filter(Boolean).join(": ")).join("; ");
  return `Still linked - ${links}.${kind === "student" ? "" : " Hand these over, or mark them Resigned or Retired."}`;
}

export const blockersOf = (db: Firestore, collegeId: string, kind: DeletionKind, id: string, data: FirebaseFirestore.DocumentData) =>
  kind === "student" ? studentDeletionBlockers(db, collegeId, id) : deletionBlockers(db, collegeId, id, data.userUid ?? null);

/** Blockers and the login's fate of one record that may be deleted by this user. */
export async function recordImpact(db: Firestore, collegeId: string, kind: DeletionKind, id: string, data: FirebaseFirestore.DocumentData) {
  const blockers = await blockersOf(db, collegeId, kind, id, data);
  if (blockers.length > 0) return { reason: linkedReason(kind, blockers), login: "none" as const };
  const linked = String((kind === "student" ? data.uid : data.userUid) ?? "") !== "";
  const own = linked ? await ownLoginUid(db, collegeId, kind, id, data) : null;
  return { reason: "", login: !linked ? "none" as const : own ? "off" as const : "kept" as const };
}

export async function studentRelatedCounts(db: Firestore, collegeId: string, ids: string[]): Promise<RelatedCount[]> {
  const college = db.collection("colleges").doc(collegeId);
  const batches = Array.from({ length: Math.ceil(ids.length / 30) }, (_, i) => ids.slice(i * 30, i * 30 + 30));
  const counts = await Promise.all(STUDENT_RELATED.map(async ({ collection, label, kept }) => {
    const found = await Promise.all(batches.map((b) => college.collection(collection).where("studentId", "in", b).count().get()));
    return { label, kept, count: found.reduce((n, s) => n + s.data().count, 0) };
  }));
  return counts.filter((c) => c.count > 0);
}
