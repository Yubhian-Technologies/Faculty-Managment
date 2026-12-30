import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { issuedCol } from "@/lib/certifications/store";
import { feeStandingOf } from "@/lib/fees/permissionServer";
import { defaultCategory, releaseState } from "@/lib/fees/rules";
import { loadMenteeAttendance, loadMenteeInternalMarks, loadMenteeResults, loadStudentSemesterRanges, type MenteeAttendance, type MenteeInternalMarks, type MenteeResults } from "@/lib/mentoring/progress";
import { ENTRY_SECTIONS, formatEntryDate, formatEntryMonth } from "@/lib/mentoring/recordSections";
import { entriesCol, toEntry } from "@/lib/mentoring/recordStore";
import { visibleToStudent } from "@/lib/mentoring/studentView";
import { computeStudentAttendanceWindows, studentDepartmentsForHistory } from "@/lib/studentAttendance/history";
import { effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import { buildOwnProfileGroups, type OwnProfileGroup } from "@/lib/students/ownProfile";
import type { StudentRecord } from "@/types";
import type { StudentFeeAccount } from "@/types/fees";
import { loadStudentCie, type StudentCieSubject } from "./cie";
import { cgpaStanding } from "./standing";

// The Student Profile: one student's whole record in one object, for the PDF (lib/pdf/studentProfileTemplate.ts).
// Every part comes from the app's own readers (mentoring progress, results, attendance, CIE, fees, certificates,
// permissions); a part that fails to load comes back empty with a note instead of failing the whole profile.
// Never included: Aadhar / ration card / bank details, mentoring notes, semester remarks, referrals / health record / disciplinary entries, meeting
// details (only how many meetings were held).

export interface StudentProfile {
  generatedAt: string;
  student: {
    id: string; name: string; rollNumber: string; course: string; department: string; secondaryDepartment: string | null;
    year: number | null; section: string; batch: string; regulation: string; status: string; photoUrl: string | null; mentorName: string | null;
    /** Not stored = Day Scholar (false), the same rule as the Gate Pass. */
    /** null = hidden from this viewer. */
    hosteller: boolean | null;
    /** Fee category: the latest fee account's (category + FR / NFR), else guessed from the admission type (no funding). */
    feeCategory: { category: "A" | "B" | "SPOT"; funding: "FR" | "NFR" | null } | null;
  };
  personal: OwnProfileGroup[];
  results: MenteeResults | null;
  internal: MenteeInternalMarks | null;
  cie: StudentCieSubject[];
  attendance: {
    semesters: { semester: number; year: number | null; inYear: number | null; from: string; to: string; held: number; attended: number; percent: number | null }[];
    current: MenteeAttendance | null;
  };
  lifecycle: { action: string; at: string; byName: string; reason: string; year: number | null; department: string; section: string }[];
  mentoring: { mentorName: string | null; meetings: number; sections: { title: string; rows: string[][]; columns: string[] }[] };
  certificates: { number: string; type: string; issuedAt: string; revoked: boolean }[];
  permissions: { total: number; recent: { title: string; category: string; from: string; to: string; status: string }[] };
  fees: { standing: string; accounts: { academicYear: string; category: "A" | "B" | "SPOT" | null; gross: number; concession: number; government: number; studentShare: number; paid: number; balance: number; status: string; funding: string; fr: { status: string; released: number; pending: number } | null }[] };
  /** Parts that could not be loaded (shown as a line in the PDF). */
  missing: string[];
}

const pct = (a: number, h: number) => (h ? Math.round((a / h) * 10000) / 100 : null);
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

/** `hidden` (Student Data Visibility) is applied to what is printed only: attendance and marks use the full record. */
export async function loadStudentProfile(db: Firestore, collegeId: string, student: StudentRecord & { id: string; uid?: string; course?: string }, hidden?: ReadonlySet<string> | null): Promise<StudentProfile> {
  const missing: string[] = [];
  const safe = async <T>(label: string, f: () => Promise<T>, fallback: T): Promise<T> => {
    try { return await f(); } catch (e) { console.error("[studentProfile]", label, (e as Error).message); missing.push(label); return fallback; }
  };
  const college = db.collection("colleges").doc(collegeId);
  const today = istDateKey(new Date());

  // Batch / regulation: the student's own, else their section's (many records were placed without them stamped).
  const needSection = !student.batch || !student.regulation;
  const sectionDoc = needSection && student.section
    ? (await college.collection("sections").where("name", "==", student.section).get().catch(() => null))?.docs
      .map((d) => d.data() as { department?: string; year?: number; courseId?: string; batch?: string; regulation?: string })
      .find((x) => x.department === student.department && Number(x.year) === Number(student.year) && (!student.courseId || !x.courseId || x.courseId === student.courseId))
    : undefined;
  const batch = student.batch || sectionDoc?.batch || "";
  const regulation = student.regulation || sectionDoc?.regulation || "";

  const [results, internal, cie, current, semesterAttendance, lifecycle, mentoring, certificates, permissions, fees] = await Promise.all([
    safe("Results", () => loadMenteeResults(db, collegeId, student.id), null),
    safe("Internal and Mid marks", () => loadMenteeInternalMarks(db, collegeId, student), null),
    safe("CIE marks", () => loadStudentCie(db, collegeId, student), [] as StudentCieSubject[]),
    safe("Current semester attendance", () => loadMenteeAttendance(db, collegeId, student, null), null),
    safe("Semester attendance", async () => {
      const ranges = (await loadStudentSemesterRanges(db, collegeId, student)).filter((r) => r.startDate && r.startDate <= today);
      if (!ranges.length) return [];
      const departments = await studentDepartmentsForHistory(db, collegeId, student);
      const windows = ranges.map((r) => ({ from: r.startDate, to: r.endDate && r.endDate < today ? r.endDate : today }));
      const figures = await computeStudentAttendanceWindows(db, collegeId, student.id, departments, windows, { joinedOn: effectiveJoiningDate(student) });
      return ranges.map((r, i) => {
        const held = figures[i]?.total.held ?? 0, attended = figures[i]?.total.attend ?? 0;
        return { semester: r.semester, year: r.year ?? null, inYear: r.inYear ?? null, from: windows[i].from, to: windows[i].to, held, attended, percent: pct(attended, held) };
      });
    }, [] as StudentProfile["attendance"]["semesters"]),
    safe("Detention history", async () => (await college.collection("students").doc(student.id).collection("lifecycleEvents").get()).docs
      .map((d) => d.data() as { action: string; at: unknown; by?: { name?: string }; reason?: string; year?: number; department?: string; section?: string })
      .map((e) => ({ action: e.action, at: iso(e.at), byName: e.by?.name ?? "", reason: e.reason ?? "", year: e.year ?? null, department: e.department ?? "", section: e.section ?? "" }))
      .sort((a, b) => a.at.localeCompare(b.at)), [] as StudentProfile["lifecycle"]),
    safe("Counselling record", async () => {
      const entries = visibleToStudent((await entriesCol(db, collegeId, student.id).limit(1000).get()).docs.map(toEntry), { self: true });
      return { mentorName: student.mentorName ?? null, meetings: entries.filter((e) => e.section === "meetings").length, sections: entryTables(entries) };
    }, { mentorName: student.mentorName ?? null, meetings: 0, sections: [] }),
    safe("Certificates", async () => (await issuedCol(db, collegeId).where("studentId", "==", student.id).get()).docs
      .map((d) => d.data() as { certificateNumber?: string; typeName?: string; issuedAt?: string; revoked?: unknown })
      .map((c) => ({ number: c.certificateNumber ?? "", type: c.typeName ?? "", issuedAt: c.issuedAt ?? "", revoked: !!c.revoked }))
      .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt)), [] as StudentProfile["certificates"]),
    safe("Permissions", async () => {
      if (!student.uid) return { total: 0, recent: [] };
      const docs = (await college.collection("approvalRequests").where("payload.studentUids", "array-contains", student.uid).get()).docs
        .map((d) => d.data() as { kind?: string; status?: string; createdAt?: string; payload?: { title?: string; categoryLabel?: string; fromDate?: string; toDate?: string } })
        .filter((r) => r.kind === "STUDENT_PERMISSION")
        .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
      return { total: docs.length, recent: docs.slice(0, 10).map((r) => ({ title: r.payload?.title ?? "", category: r.payload?.categoryLabel ?? "", from: r.payload?.fromDate ?? "", to: r.payload?.toDate ?? "", status: r.status ?? "" })) };
    }, { total: 0, recent: [] }),
    safe("Fees", async () => {
      const [accounts, standing] = await Promise.all([
        college.collection("studentFees").where("studentId", "==", student.id).get(),
        feeStandingOf(db, collegeId, student.id),
      ]);
      return {
        standing: standing.label,
        accounts: accounts.docs.map((d) => d.data() as StudentFeeAccount).sort((a, b) => a.academicYear.localeCompare(b.academicYear)).map((a) => ({
          academicYear: a.academicYear, category: a.category ?? null, gross: a.gross, concession: a.concessionTotal, government: a.govtShare, studentShare: a.studentShare,
          paid: a.paid, balance: a.balance, status: a.status, funding: a.funding,
          fr: (() => { const r = releaseState(a); return r ? { status: r.status, released: r.released, pending: r.pending } : null; })(),
        })),
      };
    }, { standing: "", accounts: [] }),
  ]);

  const lastAccount = [...fees.accounts].reverse().find((a) => a.category);
  const guessed = defaultCategory(hidden?.has("admissionType") ? "" : student.admissionType ?? "");
  const feeCategory = lastAccount?.category
    ? { category: lastAccount.category, funding: lastAccount.funding === "FR" || lastAccount.funding === "NFR" ? lastAccount.funding : null }
    : guessed ? { category: guessed, funding: null } : null;

  return {
    generatedAt: new Date().toISOString(),
    student: {
      id: student.id, name: student.name, rollNumber: student.rollNumber ?? "", course: student.course ?? "", department: student.department,
      secondaryDepartment: student.secondaryDepartment ?? null, year: student.year ?? null, section: student.section ?? "", batch,
      regulation, status: student.status ?? "REGULAR", photoUrl: student.profilePhotoUrl ?? null, mentorName: student.mentorName ?? null,
      hosteller: hidden?.has("hosteller") ? null : student.hosteller === true, feeCategory,
    },
    // Aadhar, ration card and bank details are never printed (the profile goes to Placement / T&P too).
    personal: buildOwnProfileGroups(student, { includeEmpty: false, exclude: hidden ?? undefined }).filter((g) => g.title !== "Bank & Documents"),
    results, internal, cie,
    attendance: { semesters: semesterAttendance, current },
    lifecycle, mentoring, certificates, permissions, fees, missing,
  };
}

/** The latest CGPA the profile prints (for the QR record). */
export function latestCgpa(p: StudentProfile): number | null {
  return cgpaStanding(p).cgpa;
}
