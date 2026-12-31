import { inTimetableOrder } from "@/lib/subjects/curriculumOrder";
import { breakdownTotal, internalTotal } from "@/lib/exams/midCombine";
import type { Firestore } from "firebase-admin/firestore";
import { cachedCollectionDocs } from "@/lib/firestore/sharedReads";
import { inheritedTimingCourseId } from "@/lib/timetable/sharedYearTiming";
import { istDateKey } from "@/lib/attendance/istTime";
import { effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import { computeStudentAttendanceHistory, loadSessionsInRange, studentDepartmentsForHistory } from "@/lib/studentAttendance/history";
import { loadAcademicYearConfig, windowForAcademicYear } from "@/lib/studentAttendance/academicYearWindow";
import { calcPercent } from "@/lib/studentAttendance/percentage";
import type { SubjectAttendanceCategory } from "@/lib/studentAttendance/subjectCategory";
import { type SemesterRange, type YearTiming } from "@/lib/studentAttendance/studentReportRange";
import { currentMentoringSemester, mentoringSemesterRanges, withEarlierYears } from "./semesterRanges";
import { loadPermissionRows, studentPeriods } from "./attendanceDetail";
import type { PeriodRow, PermissionRow } from "./attendanceView";
import { loadResultRules } from "@/lib/examResults/store";
import { buildStudentResults } from "@/lib/examResults/studentResults";
import { finalSubjectsOfSemester, loadPublishedSittings } from "@/lib/examResults/studentSittings";
import { resolveExamConfigForBatch } from "@/lib/exams/internalExamMarks";
import type { CourseYearTiming, ExamConfiguration, InternalExamMarksBatch, StudentRecord } from "@/types";
import type { MidMarksSheet } from "@/types/midMarks";
import { partMarks } from "@/lib/midMarks/sheet";
import { semLabel } from "@/lib/academic/format";

// The read-only "progress" a mentor sees for one student - server only. Every
// builder here reads existing data exactly as the student's own pages and the
// Exam Cell / HOD views do; nothing is written and no new stored shape is
// introduced. Authorization is the caller's job (see access.ts).

// Course-year timing dates are stored as UTC-midnight Timestamps, so the UTC date is the configured one.
function toDateStr(v: unknown): string {
  const d = (v as { toDate?: () => Date })?.toDate ? (v as { toDate: () => Date }).toDate() : new Date(v as string);
  return d.toISOString().slice(0, 10);
}

// ── Attendance ───────────────────────────────────────────────────────────────

export interface MenteeAttendance {
  /** Semesters the student has reached, for the picker. */
  semesters: { semester: number; label: string }[];
  /** What the figures cover. */
  scope: { label: string; from: string | null; to: string | null };
  subjects: { subjectId: string; code: string; name: string; held: number; attended: number; percent: number | null; category?: SubjectAttendanceCategory }[];
  total: { held: number; attended: number; percent: number | null };
  /** Every period held for the student in the scope, oldest first (brought-forward totals have none). */
  periods: PeriodRow[];
  /** The permissions that counted in the scope; null = could not be read. */
  permissions: PermissionRow[] | null;
}

/** Every semester the student has reached (years 1..their year, start date passed), with its dates and year. */
export async function loadStudentSemesterRanges(
  db: Firestore,
  collegeId: string,
  student: Pick<StudentRecord, "courseId" | "year">
): Promise<SemesterRange[]> {
  if (!student.courseId || student.year < 1) return [];
  const courseId = student.courseId;
  const years = Array.from({ length: student.year }, (_, i) => i + 1);
  const timingsCol = db.collection("colleges").doc(collegeId).collection("courseYearTimings");

  // One batched read for every year's own timing (was one round trip per year) ...
  const own = await db.getAll(...years.map((y) => timingsCol.doc(`${courseId}_year${y}`)));
  const byYear = new Map<number, CourseYearTiming>();
  years.forEach((y, i) => { if (own[i].exists) byYear.set(y, own[i].data() as CourseYearTiming); });

  // ... and, only for a year the course has no timing of its own (a shared first year's branch), the
  // shared-year manager's - resolved with the same rule as loadEffectiveTiming, from the cached
  // courses / departments and one more batched read.
  const missing = years.filter((y) => !byYear.has(y));
  if (missing.length > 0) {
    const [courseDocs, deptDocs] = await Promise.all([
      cachedCollectionDocs(db, collegeId, "courses"),
      cachedCollectionDocs(db, collegeId, "departments"),
    ]);
    const courses = courseDocs.map((d) => ({ id: d.id, ...d.data() })) as unknown as Parameters<typeof inheritedTimingCourseId>[3];
    const departments = deptDocs.map((d) => ({ id: d.id, ...d.data() })) as unknown as Parameters<typeof inheritedTimingCourseId>[2];
    const ownCourse = courses.find((c) => c.id === courseId);
    if (ownCourse) {
      const inherited = missing
        .map((year) => ({ year, id: inheritedTimingCourseId(ownCourse, year, departments, courses) }))
        .filter((x): x is { year: number; id: string } => !!x.id);
      if (inherited.length > 0) {
        const snaps = await db.getAll(...inherited.map((x) => timingsCol.doc(`${x.id}_year${x.year}`)));
        inherited.forEach((x, i) => { if (snaps[i].exists) byYear.set(x.year, snaps[i].data() as CourseYearTiming); });
      }
    }
  }

  const timings: YearTiming[] = [];
  for (const year of years) {
    const timing = byYear.get(year);
    if (!timing?.semesters?.length) continue;
    timings.push({
      year,
      semesters: timing.semesters.map((s) => ({ semester: s.semester, startDate: toDateStr(s.startDate), endDate: toDateStr(s.endDate) })),
    });
  }
  return mentoringSemesterRanges(withEarlierYears(timings, student.year), student.year, istDateKey(new Date()));
}

export async function loadMenteeAttendance(
  db: Firestore,
  collegeId: string,
  student: StudentRecord & { id: string },
  semesterParam: number | null,
  /** Reuse the department's session totals for this long (student profile tabs); unset = read live. */
  opts: { cacheMs?: number; /** Also send every period and the permissions taken. */ detail?: boolean } = {}
): Promise<MenteeAttendance> {
  const semesters = await loadStudentSemesterRanges(db, collegeId, student);

  const today = istDateKey(new Date());
  const picked = semesterParam != null ? semesters.find((s) => s.semester === semesterParam) ?? null : null;
  const chosen = picked ?? currentMentoringSemester(semesters, today);

  let from: string | null = null;
  let to: string | null = null;
  let label = "Current academic year";
  if (chosen) {
    from = chosen.startDate;
    // A running semester has no sessions past today, so its end date is safe as the bound.
    to = chosen.endDate;
    label = `Semester ${semLabel(chosen.semester, chosen.year)}${picked ? "" : " (till now)"}`;
  } else {
    const cfg = await loadAcademicYearConfig(db, collegeId);
    const win = windowForAcademicYear(cfg.currentLabel, cfg);
    if (win) {
      from = win.from;
      to = win.to;
      label = `${win.label} (till now)`;
    }
  }

  const departments = await studentDepartmentsForHistory(db, collegeId, student);
  const joinedOn = effectiveJoiningDate(student);
  const range = from && to ? { from, to } : {};
  // The counsellor's report (`detail`): one live scan serves both the totals and the period-by-period detail (it starts
  // at the joining date, as the totals do). Everyone else gets totals only, and may reuse cached ones (`cacheMs`).
  const scanned = from && to && joinedOn && joinedOn > from ? { from: joinedOn, to } : range;
  const [sessions, permissions] = opts.detail
    ? await Promise.all([
      departments.length ? loadSessionsInRange(db, collegeId, departments.slice(0, 30), scanned) : Promise.resolve([]),
      loadPermissionRows(db, collegeId, student.id, scanned.from ?? "", to ?? ""),
    ])
    : [undefined, null];
  const history = await computeStudentAttendanceHistory(db, collegeId, student.id, departments, range, { joinedOn, sessions, cacheMs: opts.cacheMs });

  const rows = history.subjects
    .map((s) => ({
      subjectId: s.subjectId,
      code: s.shortCode || s.subjectCode,
      name: s.subjectName,
      held: s.held,
      attended: s.attend,
      percent: calcPercent(s.attend, s.held),
      category: s.category,
    }));
  const subjects = await inTimetableOrder(db.collection("colleges").doc(collegeId), rows);
  const held = subjects.reduce((n, r) => n + r.held, 0);
  const attended = subjects.reduce((n, r) => n + r.attended, 0);

  return {
    semesters: semesters.map((s) => ({ semester: s.semester, label: `Semester ${semLabel(s.semester, s.year)}` })),
    scope: { label, from, to },
    subjects,
    total: { held, attended, percent: calcPercent(attended, held) },
    periods: studentPeriods(sessions ?? [], student.id, joinedOn),
    permissions,
  };
}

// ── Semester results (grades, SGPA / CGPA) ───────────────────────────────────

export interface MenteeResultSubject {
  code: string;
  name: string;
  credits: number;
  grade: string;
  points: number;
  isPass: boolean;
  /** Earlier attempts of the same subject, oldest first (only when there were any). */
  earlier: { examType: string; grade: string }[];
}

export interface MenteeSemesterResult {
  semester: number;
  year: number;
  academicYear: string;
  subjects: MenteeResultSubject[];
  sgpa: number | null;
  sgpaWithheld: boolean;
  cgpa: number | null;
  cgpaWithheld: boolean;
  /** Subject codes of this semester not passed yet. */
  backlogs: string[];
}

export interface MenteeResults {
  semesters: MenteeSemesterResult[];
  /** Subject codes of any semester still not passed (as of the latest published semester). */
  backlogs: string[];
  decimals: number;
}

export async function loadMenteeResults(db: Firestore, collegeId: string, studentId: string): Promise<MenteeResults> {
  const [{ rules }, sittings] = await Promise.all([
    loadResultRules(db, collegeId),
    loadPublishedSittings(db, collegeId, studentId),
  ]);
  // The very same engine as the student's own Results page: revaluations (best of two), the latest
  // passing attempt and the college's show rules, so mentor and student always see the same figures.
  const view = buildStudentResults(sittings, rules);

  const semesters: MenteeSemesterResult[] = view.semesters.map((sem) => {
    const finals = finalSubjectsOfSemester(sittings, sem.semester);
    const pointsOf = (code: string) => finals.find((f) => f.subjectCode.trim().toUpperCase() === code.trim().toUpperCase())?.points ?? 0;
    const own = sittings.find((x) => x.semester === sem.semester && x.examType !== "REVALUATION");
    return {
      semester: sem.semester,
      year: sem.year,
      academicYear: own?.academicYear ?? "",
      subjects: sem.subjects.map((s) => ({
        code: s.subjectCode,
        name: s.subjectName,
        credits: s.credits,
        grade: s.grade,
        points: pointsOf(s.subjectCode),
        isPass: s.isPass,
        earlier: s.attempts.slice(0, -1).map((a) => ({ examType: a.examType, grade: a.grade })),
      })),
      sgpa: sem.sgpa,
      sgpaWithheld: sem.sgpaWithheld,
      cgpa: sem.cgpa,
      cgpaWithheld: sem.cgpaWithheld,
      backlogs: sem.backlogs,
    };
  });
  return { semesters, backlogs: [...new Set(view.backlogs.map((b) => b.subjectCode))], decimals: rules.decimals };
}

// ── Internal exam marks ──────────────────────────────────────────────────────

export interface MenteeInternalSubject {
  subjectCode: string;
  subjectName: string;
  year: number | null;
  sectionName: string;
  facultyName: string;
  /** Active components in the Exam Cell's order, with this student's mark (null = not entered). */
  components: { id: string; name: string; maxMarks: number | null; marks: number | null }[];
  total: number | null;
  maxTotal: number | null;
}

/** A Mid exam's marks for the student from a sheet the Exam Cell FROZE (the final Mid marks). */
export interface MenteeMidMark {
  subjectCode: string;
  subjectName: string;
  midNumber: number;
  year: number | null;
  semester: number | null;
  facultyName: string;
  /** Out of the paper's own marks; null = absent. */
  total: number | null;
  outOf: number;
  absent: boolean;
  parts: { name: string; max: number; marks: number | "AB" | null }[];
}

export interface MenteeInternalMarks {
  subjects: MenteeInternalSubject[];
  /** Frozen Mid marks (Faculty Mid Marks sheets), by year, semester, subject and Mid. */
  mids: MenteeMidMark[];
}

export async function loadMenteeInternalMarks(
  db: Firestore,
  collegeId: string,
  student: StudentRecord & { id: string }
): Promise<MenteeInternalMarks> {
  const collegeRef = db.collection("colleges").doc(collegeId);

  // Every (department, section, year) the student has been filed under, now and
  // in earlier years - a mark sheet is kept against the section it was taken in.
  const places = new Map<string, { department: string; section: string }>();
  const addPlace = (department?: string, section?: string) => {
    if (department && section) places.set(`${department}\u0000${section}`, { department, section });
  };
  addPlace(student.department, student.section);
  addPlace(student.secondaryDepartment ?? undefined, student.section);
  try {
    const hist = await collegeRef.collection("students").doc(student.id).collection("departmentHistory").get();
    for (const d of hist.docs) {
      const h = d.data() as { department?: string; section?: string };
      addPlace(h.department, h.section);
    }
  } catch (err) {
    console.error("[counselling/internalMarks departmentHistory]", err);
  }

  // Frozen Mid marks sheets of those sections that list the student (sheets not frozen yet are not shown).
  const midSnaps = await Promise.all(
    [...places.values()].map((p) =>
      collegeRef.collection("midMarksSheets").where("department", "==", p.department).where("sectionName", "==", p.section).where("status", "==", "FROZEN").get()
        .catch((err) => { console.error("[counselling/internalMarks midMarksSheets]", err); return null; })
    )
  );
  const midSeen = new Set<string>();
  const mids: MenteeMidMark[] = [];
  for (const snap of midSnaps) for (const d of snap?.docs ?? []) {
    if (midSeen.has(d.id)) continue;
    midSeen.add(d.id);
    const sh = d.data() as MidMarksSheet;
    const e = (sh.entries ?? []).find((x) => x.studentId === student.id);
    if (!e) continue;
    const pm = partMarks(sh.sheet, e);
    mids.push({
      subjectCode: sh.subjectCode ?? "", subjectName: sh.subjectName, midNumber: sh.midNumber, year: sh.year ?? null, semester: sh.semester ?? null,
      facultyName: sh.facultyName, total: e.absent ? null : e.total, outOf: sh.sheet?.paperMax ?? 0, absent: !!e.absent,
      parts: (sh.sheet?.parts ?? []).map((p) => ({ name: p.label, max: p.max, marks: (pm[p.id] ?? null) as number | "AB" | null })),
    });
  }
  mids.sort((a, b) => (a.year ?? 0) - (b.year ?? 0) || (a.semester ?? 0) - (b.semester ?? 0) || a.subjectCode.localeCompare(b.subjectCode) || a.midNumber - b.midNumber);

  const seen = new Set<string>();
  const batches: InternalExamMarksBatch[] = [];
  const snaps = await Promise.all(
    [...places.values()].map((p) =>
      collegeRef.collection("internalExamMarks").where("department", "==", p.department).where("sectionName", "==", p.section).get()
    )
  );
  for (const s of snaps) {
    for (const d of s.docs) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const b = { id: d.id, ...d.data() } as InternalExamMarksBatch;
      // Submitted marks, plus any component the Exam Cell itself entered and locked (its Mid upload) on a sheet the
      // faculty has not submitted yet - a draft is otherwise still the faculty's own work in progress.
      if (b.status !== "SUBMITTED" && Object.keys((b as { examCellLocks?: Record<string, unknown> }).examCellLocks ?? {}).length === 0) continue;
      if (!(b.entries ?? []).some((e) => e.studentId === student.id)) continue;
      batches.push(b);
    }
  }

  const configByBatch = new Map<string, ExamConfiguration | null>();
  await Promise.all(
    batches.map(async (b) => {
      try {
        const r = await resolveExamConfigForBatch(db, collegeRef, b);
        configByBatch.set(b.id, r?.config ?? null);
      } catch (err) {
        console.error("[counselling/internalMarks config]", err);
        configByBatch.set(b.id, null);
      }
    })
  );

  const subjects: MenteeInternalSubject[] = batches.map((b) => {
    const entry = (b.entries ?? []).find((e) => e.studentId === student.id)!;
    const config = configByBatch.get(b.id) ?? null;
    const locks = (b as { examCellLocks?: Record<string, unknown> }).examCellLocks ?? {};
    const configured = config
      ? [...config.components].filter((c) => c.isActive && (b.status === "SUBMITTED" || !!locks[c.id])).sort((a, c) => a.order - c.order)
      : [];
    const components = configured.length > 0
      ? configured.map((c) => ({ id: c.id, name: c.name, maxMarks: c.maxMarks, marks: entry.componentMarks?.[c.id] ?? null }))
      : Object.entries(entry.componentMarks ?? {}).filter(([id]) => b.status === "SUBMITTED" || !!locks[id]).map(([id, marks]) => ({ id, name: id, maxMarks: null, marks: marks ?? null }));
    const entered = components.filter((c) => c.marks != null);
    return {
      subjectCode: b.subjectCode,
      subjectName: b.subjectName,
      year: b.year ?? null,
      sectionName: b.sectionName,
      facultyName: b.facultyName,
      components,
      // Added up, or Best x 0.8 + Least x 0.2 of the two Mid components when the Exam Cell chose that (midCombine.ts).
      total: configured.length > 0
        ? internalTotal(configured, config?.midCombine, (c) => entry.componentMarks?.[c.id] ?? null)
        : entered.length > 0 ? entered.reduce((n, c) => n + (c.marks as number), 0) : null,
      maxTotal: configured.length > 0
        ? breakdownTotal(configured, config?.midCombine)
        : components.every((c) => c.maxMarks != null) && components.length > 0
          ? components.reduce((n, c) => n + (c.maxMarks as number), 0)
          : null,
    };
  });
  subjects.sort((a, b) => (a.year ?? 0) - (b.year ?? 0) || a.subjectName.localeCompare(b.subjectName));
  return { subjects, mids };
}

// ── Overall attendance for a counsellor's list ───────────────────────────────

const LIST_ATTENDANCE_CACHE_MS = 120_000;

/**
 * Overall attendance % of each student for the list page: the same figure as the "Total" on the student's
 * Attendance tab (current semester so far, joining date applied). Students of one course + year share the
 * semester dates, and the department scan is shared through `cacheMs` (one scan per department, not one
 * per student). Best effort: a student whose figure cannot be worked out is simply left out (shown "-").
 */
export async function loadMenteeOverallPercents(
  db: Firestore,
  collegeId: string,
  students: (Pick<StudentRecord, "courseId" | "year" | "department"> & { id: string; secondaryDepartment?: string | null; joiningDate?: unknown })[]
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const today = istDateKey(new Date());
  const rangeOf = new Map<string, Promise<{ from: string; to: string } | null>>();
  await Promise.all(students.map(async (s) => {
    try {
      const key = `${s.courseId}|${s.year}`;
      if (!rangeOf.has(key)) {
        rangeOf.set(key, loadStudentSemesterRanges(db, collegeId, s).then((sems) => {
          const cur = currentMentoringSemester(sems, today);
          return cur ? { from: cur.startDate, to: cur.endDate } : null;
        }));
      }
      const range = await rangeOf.get(key)!;
      if (!range) return;
      const departments = [s.department, s.secondaryDepartment].filter((d): d is string => !!d);
      const h = await computeStudentAttendanceHistory(
        db, collegeId, s.id, departments, range,
        { joinedOn: effectiveJoiningDate(s as StudentRecord), cacheMs: LIST_ATTENDANCE_CACHE_MS }
      );
      const percent = calcPercent(h.total.attend, h.total.held);
      if (percent != null) out.set(s.id, percent);
    } catch (err) {
      console.error("[mentoring/list attendance]", s.id, err);
    }
  }));
  return out;
}
