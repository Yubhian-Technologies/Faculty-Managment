import type { Firestore } from "firebase-admin/firestore";
import { issuedCol } from "@/lib/certifications/store";
import { feeStandingOf } from "@/lib/fees/permissionServer";
import { releaseState } from "@/lib/fees/rules";
import { ENTRY_SECTIONS, formatEntryDate, formatEntryMonth } from "@/lib/mentoring/recordSections";
import { entriesCol, toEntry } from "@/lib/mentoring/recordStore";
import { visibleToStudent } from "@/lib/mentoring/studentView";
import type { StudentRecord } from "@/types";
import type { StudentFeeAccount } from "@/types/fees";
import type { StudentProfile } from "./assemble";

// The parts of a student's record, one loader each: the Profile PDF (assemble.ts) reads all of them, the on-screen
// profile tabs (api/college/students/[id]/profile-view) read only the one that is open.

const iso = (v: unknown): string => {
  if (!v) return "";
  if (typeof v === "string") return v;
  const t = v as { toDate?: () => Date; _seconds?: number };
  if (t.toDate) return t.toDate().toISOString();
  if (v instanceof Date) return v.toISOString();
  return typeof t._seconds === "number" ? new Date(t._seconds * 1000).toISOString() : "";
};

/** The mentoring record entries worth printing, as small tables (files, document ticks and meeting details left out). */
function entryTables(entries: { section: string; semester: number | null; values: Record<string, string | boolean | string[]> }[]) {
  const out: StudentProfile["mentoring"]["sections"] = [];
  for (const sec of ENTRY_SECTIONS) {
    if (sec.key === "meetings") continue;
    const rows = entries.filter((e) => e.section === sec.key);
    if (!rows.length) continue;
    const cols = sec.columns.filter((c) => c.kind !== "file" && c.key !== "docReceived");
    const fmt = (c: (typeof cols)[number], v: unknown) => {
      if (v === undefined || v === null || v === "") return "";
      if (Array.isArray(v)) return v.join(", ");
      if (typeof v === "boolean") return v ? "Yes" : "No";
      if (c.kind === "date") return formatEntryDate(String(v));
      if (c.kind === "month") return formatEntryMonth(String(v));
      return String(v);
    };
    const table = rows.map((r) => cols.map((c) => fmt(c, r.values[c.key])));
    const used = cols.map((_, i) => table.some((row) => row[i]));
    out.push({ title: sec.title, columns: cols.filter((_, i) => used[i]).map((c) => c.label), rows: table.map((row) => row.filter((_, i) => used[i])) });
  }
  return out;
}

export async function loadLifecycle(db: Firestore, collegeId: string, studentId: string): Promise<StudentProfile["lifecycle"]> {
  return (await db.collection("colleges").doc(collegeId).collection("students").doc(studentId).collection("lifecycleEvents").get()).docs
    .map((d) => d.data() as { action: string; at: unknown; by?: { name?: string }; reason?: string; year?: number; department?: string; section?: string })
    .map((e) => ({ action: e.action, at: iso(e.at), byName: e.by?.name ?? "", reason: e.reason ?? "", year: e.year ?? null, department: e.department ?? "", section: e.section ?? "" }))
    .sort((a, b) => a.at.localeCompare(b.at));
}

export async function loadCounselling(db: Firestore, collegeId: string, student: Pick<StudentRecord, "mentorName"> & { id: string }): Promise<StudentProfile["mentoring"]> {
  const entries = visibleToStudent((await entriesCol(db, collegeId, student.id).limit(1000).get()).docs.map(toEntry), { self: true });
  return { mentorName: student.mentorName ?? null, meetings: entries.filter((e) => e.section === "meetings").length, sections: entryTables(entries) };
}

export async function loadCertificates(db: Firestore, collegeId: string, studentId: string): Promise<StudentProfile["certificates"]> {
  return (await issuedCol(db, collegeId).where("studentId", "==", studentId).get()).docs
    .map((d) => d.data() as { certificateNumber?: string; typeName?: string; issuedAt?: string; revoked?: unknown })
    .map((c) => ({ number: c.certificateNumber ?? "", type: c.typeName ?? "", issuedAt: c.issuedAt ?? "", revoked: !!c.revoked }))
    .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
}

export async function loadPermissions(db: Firestore, collegeId: string, studentUid: string | undefined): Promise<StudentProfile["permissions"]> {
  if (!studentUid) return { total: 0, recent: [] };
  const docs = (await db.collection("colleges").doc(collegeId).collection("approvalRequests").where("payload.studentUids", "array-contains", studentUid).get()).docs
    .map((d) => d.data() as { kind?: string; status?: string; createdAt?: string; payload?: { title?: string; categoryLabel?: string; fromDate?: string; toDate?: string } })
    .filter((r) => r.kind === "STUDENT_PERMISSION")
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  return { total: docs.length, recent: docs.slice(0, 10).map((r) => ({ title: r.payload?.title ?? "", category: r.payload?.categoryLabel ?? "", from: r.payload?.fromDate ?? "", to: r.payload?.toDate ?? "", status: r.status ?? "" })) };
}

export async function loadFees(db: Firestore, collegeId: string, studentId: string): Promise<StudentProfile["fees"]> {
  const [accounts, standing] = await Promise.all([
    db.collection("colleges").doc(collegeId).collection("studentFees").where("studentId", "==", studentId).get(),
    feeStandingOf(db, collegeId, studentId),
  ]);
  return {
    standing: standing.label,
    accounts: accounts.docs.map((d) => d.data() as StudentFeeAccount).sort((a, b) => a.academicYear.localeCompare(b.academicYear)).map((a) => ({
      academicYear: a.academicYear, category: a.category ?? null, gross: a.gross, concession: a.concessionTotal, government: a.govtShare, studentShare: a.studentShare,
      paid: a.paid, balance: a.balance, status: a.status, funding: a.funding,
      fr: (() => { const r = releaseState(a); return r ? { status: r.status, released: r.released, pending: r.pending } : null; })(),
    })),
  };
}
