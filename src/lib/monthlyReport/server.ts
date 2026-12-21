import type { Firestore } from "firebase-admin/firestore";
import type { MonthlyReport, MonthlyReportSection } from "@/types/monthlyReport";
import { DEFAULT_SECTIONS } from "./rules";

// Firestore side of the Monthly Department Report (types/monthlyReport.ts).

export const sectionsRef = (db: Firestore, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("settings").doc("monthlyReportSections");

export const reportsCol = (db: Firestore, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("monthlyReports");

export const reportId = (month: string, departmentId: string) => `${month}__${departmentId}`;

/** The college's sections (removed ones included, `active: false`); the template until saved. */
export async function loadSections(db: Firestore, collegeId: string): Promise<{ sections: MonthlyReportSection[]; rev: number }> {
  const d = (await sectionsRef(db, collegeId).get()).data() as { sections?: MonthlyReportSection[]; rev?: number } | undefined;
  return { sections: d?.sections?.length ? d.sections : DEFAULT_SECTIONS, rev: d?.rev ?? 0 };
}

function iso(v: unknown): string | undefined {
  const t = v as { toDate?: () => Date } | Date | undefined;
  if (!t) return undefined;
  return (t instanceof Date ? t : t.toDate?.())?.toISOString();
}

export function toReport(id: string, d: FirebaseFirestore.DocumentData): MonthlyReport {
  return {
    id, month: d.month, departmentId: d.departmentId, departmentName: d.departmentName ?? "",
    status: d.status === "SUBMITTED" ? "SUBMITTED" : "DRAFT", entries: d.entries ?? {}, rev: d.rev ?? 0,
    autoEntries: d.autoEntries ?? {}, hidden: d.hidden ?? [],
    updatedAt: iso(d.updatedAt), updatedByName: d.updatedByName, submittedAt: iso(d.submittedAt), submittedByName: d.submittedByName,
    reopenedAt: iso(d.reopenedAt), reopenedByName: d.reopenedByName, reopenReason: d.reopenReason,
  };
}

/** Active departments of the college, by name. */
export async function activeDepartments(db: Firestore, collegeId: string): Promise<{ id: string; name: string }[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("departments").select("name", "isActive").get();
  return snap.docs
    .filter((d) => d.get("isActive") !== false)
    .map((d) => ({ id: d.id, name: String(d.get("name") ?? "").trim() }))
    .filter((d) => d.name)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function actorName(db: Firestore, collegeId: string, uid: string): Promise<string> {
  const u = (await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get()).data() as { name?: string } | undefined;
  return u?.name?.trim() || "Unknown";
}
