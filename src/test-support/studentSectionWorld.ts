import { Timestamp } from "firebase-admin/firestore";
import type { FakeFirestore } from "@/test-support/fakeFirestore";

// A small college used by the student timetable route tests (student/me/today, student/me/timetable): two sections
// of one department, a sub-department section whose timing is inherited, lab splits, elective periods, mid-scoped
// and CRT-dated slots, and one substitution. "Wednesday 16/12/2026, 10:30 IST" is the day the tests run on.

export const WEDNESDAY = new Date("2026-12-16T05:00:00Z");
export const SUNDAY = new Date("2026-12-20T05:00:00Z");

const ts = (iso: string) => Timestamp.fromDate(new Date(iso));
const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];
const PERIODS = [1, 2, 3, 4, 5, 6, 7].map((p) => ({ period: p, startTime: `${String(8 + p).padStart(2, "0")}:00`, endTime: `${String(8 + p).padStart(2, "0")}:50` }));

export const timingDoc = (courseId: string, year: number, sems: number[]) => ({
  id: `${courseId}_year${year}`, collegeId: "c1", departmentId: "d1", courseId, year,
  collegeStartTime: "09:00", collegeEndTime: "16:00", numberOfPeriods: 7, periodDurationMinutes: 50,
  lunchBreak: { afterPeriod: 4, durationMinutes: 40 }, shortBreaks: [], periods: PERIODS,
  semesters: sems.map((s, i) => ({
    semester: s,
    startDate: ts(i === 0 ? "2026-07-01T00:00:00Z" : "2027-06-01T00:00:00Z"),
    endDate: ts(i === 0 ? "2027-05-31T00:00:00Z" : "2027-12-01T00:00:00Z"),
  })),
});

export interface WorldOptions {
  /** Which college id to seed (default c1). */
  college?: string;
  /** Subjects of the course (the first 6 are the ones the timetable uses). */
  courseSubjects?: number;
  /** Curriculum rows per course subject (what `curriculumSerials` reads). */
  curriculumRows?: number;
  /** none = no lab setting documents; split = two lab settings (batch-wise by faculty / by period). */
  labSettings?: "none" | "split";
  /** Marks added to the section's Wednesday: elective, mid-scoped and CRT-dated periods. */
  extras?: boolean;
  /** A substitution on Wednesday period 2 of section A. */
  substitution?: boolean;
  /** Written into the course subjects' names so two colleges are told apart. */
  label?: string;
}

/** The ids the tests refer to. */
export const IDS = {
  secA: "secA", secB: "secB", secBS: "secBS",
  s1: "s1", s2: "s2", s3: "s3", s4: "s4", s5: "s5", s6: "s6",
} as const;

export function seedStudentWorld(fake: FakeFirestore, o: WorldOptions = {}) {
  const college = o.college ?? "c1";
  const C = `colleges/${college}`;
  const label = o.label ?? "";
  const nSubjects = o.courseSubjects ?? 12;
  const rows = o.curriculumRows ?? 2;

  fake.seed(`${C}/departments/d1`, { name: "CSE", code: "CSE", isActive: true, assignedYears: [2, 3, 4], collegeId: college });
  fake.seed(`${C}/departments/d0`, { name: "BASIC SCIENCE", code: "BS", isActive: true, assignedYears: [1], hasSubDepartments: true, collegeId: college });
  fake.seed(`${C}/departments/d2`, { name: "BS-ENGLISH", code: "BSE", isActive: true, parentDepartmentId: "d0", collegeId: college });
  for (let i = 0; i < 4; i++) fake.seed(`${C}/departments/f${i}`, { name: `DEPT${i}`, code: `D${i}`, isActive: true, assignedYears: [2, 3, 4], collegeId: college });

  fake.seed(`${C}/courses/cCSE`, { name: "B.Tech", code: "BTECH", departmentId: "d1", catalogId: "cat1", durationYears: 4, isActive: true });
  fake.seed(`${C}/courses/cBS`, { name: "B.Tech", code: "BTECH", departmentId: "d0", catalogId: "cat1", durationYears: 4, isActive: true });
  fake.seed(`${C}/courses/cBSE`, { name: "B.Tech", code: "BTECH", departmentId: "d2", catalogId: "cat1", durationYears: 4, isActive: true });
  fake.seed(`${C}/courses/cX`, { name: "M.Tech", code: "MTECH", departmentId: "f0", catalogId: "cat9", durationYears: 2, isActive: true });
  for (let i = 0; i < 3; i++) fake.seed(`${C}/courses/cf${i}`, { name: "B.Tech", code: "BTECH", departmentId: `f${i}`, catalogId: "cat1", durationYears: 4, isActive: true });

  fake.seed(`${C}/courseYearTimings/cCSE_year2`, { ...timingDoc("cCSE", 2, [3, 4]), collegeId: college });
  fake.seed(`${C}/courseYearTimings/cBS_year1`, { ...timingDoc("cBS", 1, [1, 2]), collegeId: college });

  fake.seed(`${C}/sections/secA`, { department: "CSE", name: "A", year: 2, courseId: "cCSE", courseName: "B.Tech" });
  fake.seed(`${C}/sections/secB`, { department: "CSE", name: "B", year: 2, courseId: "cCSE", courseName: "B.Tech" });
  fake.seed(`${C}/sections/secBS`, { department: "BS-ENGLISH", name: "A", year: 1, courseId: "cBSE", courseName: "B.Tech" });

  const student = (id: string, uid: string, dept: string, section: string, year: number, extra: Record<string, unknown> = {}) =>
    fake.seed(`${C}/students/${id}`, { uid, name: `Student ${id}`, rollNumber: id.toUpperCase(), department: dept, section, year, status: "REGULAR", labBatch: "Batch 1", ...extra });
  student("s1", "u1", "CSE", "A", 2);
  student("s2", "u2", "CSE", "A", 2, { labBatch: "Batch 2" });
  student("s3", "u3", "CSE", "B", 2);
  student("s4", "u4", "BS-ENGLISH", "A", 1);
  student("s5", "u5", "CSE", "A", 2, { mustChangePassword: true });
  student("s6", "u6", "CSE", "Z", 2); // a section that does not exist

  const used: [string, string][] = [["m1", "THEORY"], ["m2", "THEORY"], ["m3", "THEORY"], ["m4", "THEORY"], ["l1", "PRACTICAL"], ["l2", "PRACTICAL"]];
  for (let i = 0; i < nSubjects; i++) {
    const [id, type] = i < used.length ? used[i] : [`x${i}`, "THEORY"];
    fake.seed(`${C}/subjects/${id}`, { courseId: "cCSE", name: `${label}Subject ${id}`, code: id.toUpperCase(), shortCode: `S-${id}`, type });
    for (let r = 0; r < rows; r++) {
      fake.seed(`${C}/subjectSemesterAssignments/${id}_${r}`, { subjectId: id, department: r === 0 ? "CSE" : `DEPT${r}`, serialNumber: i + 1, isActive: true, semester: 3 });
    }
  }
  // Subjects of the sub-department section's course.
  for (const [id, type] of used.slice(0, 3)) fake.seed(`${C}/subjects/b${id}`, { courseId: "cBSE", name: `BS ${id}`, code: `B${id}`, shortCode: `B-${id}`, type });
  // A subject filed under ANOTHER course (a slot may name it) - and one with no short code.
  fake.seed(`${C}/subjects/crt`, { courseId: "cX", name: "CRT", code: "CRT", shortCode: "CRT", type: "NON_TEACHING" });
  fake.seed(`${C}/subjects/el1`, { courseId: "cX", name: "Elective One", code: "EL1", type: "THEORY" });
  fake.seed(`${C}/subjects/el2`, { courseId: "cX", name: "Elective Two", code: "EL2", shortCode: "E-2", type: "THEORY" });

  const slot = (id: string, d: Record<string, unknown>) => fake.seed(`${C}/timetableSlots/${id}`, d);
  const pattern: [string, string, string][] = [
    ["m1", "fac0", ""], ["m2", "fac1", ""], ["m3", "fac2", ""], ["m4", "fac3", ""], ["l1", "fac4", "Batch 1"], ["l1", "fac5", "Batch 2"], ["l2", "fac6", "Batch 1"],
  ];
  for (const sec of ["secA", "secB"]) {
    for (const day of DAYS) pattern.forEach(([subjectId, facultyId, labBatch], i) => {
      slot(`${sec}_${day}_${i + 1}`, {
        sectionId: sec, day, periodNumber: i + 1, subjectId, subjectName: `${label}Subject ${subjectId}`, facultyId, facultyName: `Faculty ${facultyId}`,
        courseId: "cCSE", year: 2, semester: 3, assignmentId: `as_${sec}_${i}`, classroom: `R${i + 1}`, ...(labBatch ? { labBatch } : {}),
      });
    });
  }
  for (const [i, sid] of ["bm1", "bm2", "bm3"].entries()) {
    slot(`secBS_WED_${i + 1}`, { sectionId: "secBS", day: "WED", periodNumber: i + 1, subjectId: sid, subjectName: `BS ${sid}`, facultyId: `bf${i}`, facultyName: `BS Faculty ${i}`, courseId: "cBSE", year: 1, semester: 1, assignmentId: `as_bs_${i}` });
  }
  // A slot of the previous semester and one of an older academic year: both must stay out of the current view.
  slot("secA_WED_old_sem", { sectionId: "secA", day: "WED", periodNumber: 1, subjectId: "m1", subjectName: "Old Semester", facultyId: "fac0", courseId: "cCSE", year: 2, semester: 2, assignmentId: "as_old" });
  slot("secA_WED_old_year", { sectionId: "secA", day: "WED", periodNumber: 2, subjectId: "m2", subjectName: "Old Year", facultyId: "fac1", courseId: "cCSE", year: 2, semester: 3, academicYear: "2019-20", assignmentId: "as_old2" });

  for (let i = 0; i < 6; i++) {
    fake.seed(`${C}/teachingAssignments/ta${i}`, { sectionId: "secA", subjectId: used[i][0], subjectName: `${label}Subject ${used[i][0]}`, isPast: false, semester: 3, cellColor: i % 2 ? "#eef" : "#fee", facultyId: `fac${i}` });
  }
  fake.seed(`${C}/teachingAssignments/taPast`, { sectionId: "secA", subjectId: "m1", isPast: true, semester: 3 });
  fake.seed(`${C}/teachingAssignments/taOtherSem`, { sectionId: "secA", subjectId: "m2", isPast: false, semester: 2 });

  if (o.labSettings === "split") {
    fake.seed(`${C}/sectionLabBatchSettings/secA_l1`, { collegeId: college, sectionId: "secA", subjectId: "l1", batchWise: true, batchByFaculty: { fac4: "Batch 1" } });
    fake.seed(`${C}/sectionLabBatchSettings/secA_l2`, { collegeId: college, sectionId: "secA", subjectId: "l2", batchWise: true, batchByFaculty: {}, batchByPeriod: { WED_7: "Batch 2" } });
    fake.seed(`${C}/sectionLabBatchSettings/secB_l1`, { collegeId: college, sectionId: "secB", subjectId: "l1", batchWise: false, batchByFaculty: {} });
  }

  if (o.extras) {
    // Elective periods (one per batch), a mid-scoped pair and CRT-dated slots, all on Wednesday of section A.
    slot("secA_WED_3_E1", { sectionId: "secA", day: "WED", periodNumber: 3, subjectId: "el1", subjectName: "Elective One", facultyId: "fe1", courseId: "cCSE", year: 2, semester: 3, assignmentId: "as_e1", electiveGroupId: "g1", electiveBatch: "E1" });
    slot("secA_WED_3_E2", { sectionId: "secA", day: "WED", periodNumber: 3, subjectId: "el2", subjectName: "Elective Two", facultyId: "fe2", courseId: "cCSE", year: 2, semester: 3, assignmentId: "as_e2", electiveGroupId: "g1", electiveBatch: "E2" });
    slot("secA_WED_4_mid1", { sectionId: "secA", day: "WED", periodNumber: 4, subjectId: "m1", subjectName: "Mid One Only", facultyId: "fac0", courseId: "cCSE", year: 2, semester: 3, assignmentId: "as_mid1", midScope: 1 });
    slot("secA_WED_4_mid2", { sectionId: "secA", day: "WED", periodNumber: 4, subjectId: "m2", subjectName: "Mid Two Only", facultyId: "fac1", courseId: "cCSE", year: 2, semester: 3, assignmentId: "as_mid2", midScope: 2 });
    slot("secA_WED_2_crtOn", { sectionId: "secA", day: "WED", periodNumber: 2, subjectId: "crt", subjectName: "CRT", facultyId: "fc", courseId: "cCSE", year: 2, semester: 3, assignmentId: "as_crt", activeFrom: "2026-12-15", activeTo: "2026-12-18" });
    slot("secA_WED_2_crtFuture", { sectionId: "secA", day: "WED", periodNumber: 2, subjectId: "crt", subjectName: "CRT Later", facultyId: "fc", courseId: "cCSE", year: 2, semester: 3, assignmentId: "as_crt2", activeFrom: "2026-12-17" });
    slot("secA_WED_2_crtPast", { sectionId: "secA", day: "WED", periodNumber: 2, subjectId: "crt", subjectName: "CRT Earlier", facultyId: "fc", courseId: "cCSE", year: 2, semester: 3, assignmentId: "as_crt3", activeTo: "2026-12-15" });
    fake.seed(`${C}/examMidSchedules/mid1`, { courseId: "cCSE", courseName: "B.Tech", semester: 3, midNumber: 1, fromDate: "2026-12-20", toDate: "2026-12-24" });
    fake.seed(`${C}/examMidSchedules/mid2`, { courseId: "cCSE", courseName: "B.Tech", semester: 3, midNumber: 2, fromDate: "2027-02-10", toDate: "2027-02-14" });
  }

  if (o.substitution) {
    fake.seed(`${C}/leaveRequests/lvA`, {
      status: "APPROVED", uid: "lu9", employeeName: "Leaver A", fromDate: ts("2026-12-16T00:00:00Z"), toDate: ts("2026-12-16T00:00:00Z"),
      periodSubstitutions: [{ date: "2026-12-16", timetableSlotId: "secA_WED_2", sectionId: "secA", day: "WED", periodNumber: 2, sectionName: "A", subjectName: "Subject m2", substituteFacultyId: "f9", substituteFacultyName: "Sub Teacher" }],
    });
  }
}

/** The academic year the tests' college resolves to on `WEDNESDAY` (no academic session saved). */
export const ACADEMIC_YEAR_FOR_TESTS = "2026-27";
