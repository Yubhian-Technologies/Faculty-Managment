import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { defaultCategory } from "@/lib/fees/rules";
import { loadMenteeAttendance, loadMenteeInternalMarks, loadMenteeResults, loadStudentSemesterRanges, type MenteeAttendance, type MenteeInternalMarks, type MenteeResults } from "@/lib/mentoring/progress";
import { computeStudentAttendanceWindows, studentDepartmentsForHistory } from "@/lib/studentAttendance/history";
import { effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import { buildOwnProfileGroups, type OwnProfileGroup } from "@/lib/students/ownProfile";
import type { StudentRecord } from "@/types";
import { loadCertificates, loadCounselling, loadFees, loadLifecycle, loadPermissions } from "./parts";
import { cgpaStanding } from "./standing";

// The Student Profile: one student's whole record in one object, for the PDF (lib/pdf/studentProfileTemplate.ts).
// Every part comes from the app's own readers (mentoring progress, results, attendance, fees, certificates,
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

  const [results, internal, current, semesterAttendance, lifecycle, mentoring, certificates, permissions, fees] = await Promise.all([
    safe("Results", () => loadMenteeResults(db, collegeId, student.id), null),
    safe("Internal and Mid marks", () => loadMenteeInternalMarks(db, collegeId, student), null),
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
    safe("Detention history", () => loadLifecycle(db, collegeId, student.id), [] as StudentProfile["lifecycle"]),
    safe("Counselling record", () => loadCounselling(db, collegeId, student), { mentorName: student.mentorName ?? null, meetings: 0, sections: [] }),
    safe("Certificates", () => loadCertificates(db, collegeId, student.id), [] as StudentProfile["certificates"]),
    safe("Permissions", () => loadPermissions(db, collegeId, student.uid), { total: 0, recent: [] }),
    safe("Fees", () => loadFees(db, collegeId, student.id), { standing: "", accounts: [] }),
  ]);

  const lastAccount = [...fees.accounts].reverse().find((a) => a.category);
  const guessed = defaultCategory(hidden?.has("admissionType") ? "" : student.admissionType ?? "");
  const feeCategory = lastAccount?.category
    ? { category: lastAccount.category, funding: lastAccount.funding === "FR" ? "FR" as const : lastAccount.funding === "NFR" ? "NFR" as const : null }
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
    results, internal,
    attendance: { semesters: semesterAttendance, current },
    lifecycle, mentoring, certificates, permissions, fees, missing,
  };
}

/** The latest CGPA the profile prints (for the QR record). */
export function latestCgpa(p: StudentProfile): number | null {
  return cgpaStanding(p).cgpa;
}
