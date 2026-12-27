import type { DocumentReference, Firestore } from "firebase-admin/firestore";
import { toRoman } from "@/lib/academic/format";
import { loadEffectiveTiming, resolveCurrentSemester, semesterOnDate, SEMESTERS_ENDED } from "@/lib/college/semester";
import { resolveExamConfigForBatch } from "@/lib/exams/internalExamMarks";
import { fromStored } from "@/lib/college/semesterDates";
import { codeOf, departmentCodes, receiptClassLine } from "@/lib/fees/classLine";
import { midRanges, type MidExamDays, type MidRange } from "@/lib/studentAttendance/registerMids";
import { classScopeOf } from "@/lib/college/holidayScope";
import { loadClassCalendar, noClassReason, timetableDayFor } from "@/lib/studentAttendance/classDay";
import { candidateSlots, spreadBroughtForward, type BfStudent, type Spread } from "@/lib/studentAttendance/bfSpread";
import { cieColumn, midColumn, type Assessment, type AssessmentExtraColumn } from "@/lib/studentAttendance/subjectRegisterBook";
import { loadMidSettings } from "@/lib/exams/midSettings";
import { isMidBankSubject } from "@/lib/midBank/sections";
import { midMarksSheetId } from "@/lib/midMarks/server";
import { ceaMarksCol, planAndSettings } from "@/lib/cea/marksServer";
import { ceaSheetId } from "@/lib/cea/marks";
import type { CeaMarksSheet, CourseYearTiming, ExamConfigComponent, InternalExamMarksBatch, TeachingAssignment } from "@/types";
import type { MidMarksSheet } from "@/types/midMarks";

// What the Subject Attendance Register prints besides the attendance: the header (faculty, class, semester, academic
// year) and the Assessment page's internal marks.
//
// Header: the teaching assignment's own semester / academic year when it carries them; otherwise the course-year's
// Semester Dates for the register's dates (the semester holding the From date, else the working one) and that
// semester's academic year. Class = the college's short form, as on fee receipts ("II B.Tech. CSE") + " - A".
//
// Marks: the internal-marks sheet of this teaching assignment (`internalExamMarks/{assignmentId}`, one per faculty +
// section + subject). Its components (names, maxima) come from the Exam Cell's configuration, so the columns show even
// before marks are entered; a mark is printed only once the sheet is SUBMITTED, or for a component the Exam Cell itself
// entered and locked (the same rule the counselling view uses). Anything unreadable leaves it blank - the register
// itself never fails on it. Reads: 2 documents + the configuration (1-2) + the timing (1, only when needed) + the
// department codes (cached 10 minutes). Mid 1 / Mid 2 / CIE columns: `loadMidAndCie` below.

export interface RegisterMeta {
  facultyName: string;
  courseName: string;
  year: number | null;
  semester: number | null;
  academicYear: string;
  /** "II B.Tech. CSE - A" */
  classLine: string;
  /** "II Year · I Semester" ("" when not known) */
  semesterLabel: string;
}

export interface RegisterSectionInfo { name: string; department: string; courseId?: string | null; courseName?: string | null; year?: number | null }

/** "II Year · I Semester": the position in the year read from the number either way it is stored (1-2, or 3-4). */
export function registerSemesterLabel(year: number | null, semester: number | null): string {
  if (!semester || semester < 1) return "";
  const pos = ((semester - 1) % 2) + 1;
  return year ? `${toRoman(year)} Year · ${toRoman(pos)} Semester` : `Semester ${semester}`;
}

/** The semester of the register's dates and its academic year, from the course-year's Semester Dates. */
export function semesterForDates(timing: Pick<CourseYearTiming, "semesters"> | null, from: string): { semester: number | null; academicYear: string } {
  const at = new Date(`${from}T12:00:00+05:30`);
  const found = semesterOnDate(timing, at) ?? resolveCurrentSemester(timing, at);
  const semester = found == null || found === SEMESTERS_ENDED ? null : found;
  const academicYear = semester == null ? "" : (timing?.semesters ?? []).find((s) => s.semester === semester)?.academicYear ?? "";
  return { semester, academicYear };
}

export async function loadRegisterExtras(
  db: Firestore,
  collegeRef: DocumentReference,
  args: { assignmentId: string; subjectId: string; section: RegisterSectionInfo; from: string },
): Promise<{ meta: RegisterMeta; assessment: Assessment | null }> {
  const { section } = args;
  const [aSnap, bSnap] = await Promise.all([
    collegeRef.collection("teachingAssignments").doc(args.assignmentId).get(),
    collegeRef.collection("internalExamMarks").doc(args.assignmentId).get(),
  ]);
  const a = (aSnap.exists ? aSnap.data() : {}) as Partial<TeachingAssignment>;
  const batch = bSnap.exists ? ({ id: bSnap.id, ...bSnap.data() } as InternalExamMarksBatch) : null;
  const year = a.year ?? batch?.year ?? section.year ?? null;
  const courseId = a.courseId ?? batch?.courseId ?? section.courseId ?? null;
  const courseName = a.courseName ?? batch?.courseName ?? section.courseName ?? "";

  let semester = typeof a.timetableSemester === "number" ? a.timetableSemester : null;
  let academicYear = a.assignmentAcademicYear ?? "";
  if ((semester == null || !academicYear) && courseId && year != null) {
    try {
      const fromDates = semesterForDates(await loadEffectiveTiming(db, collegeRef.id, courseId, year), args.from);
      semester ??= fromDates.semester;
      if (!academicYear && fromDates.semester === semester) academicYear = fromDates.academicYear;
    } catch (err) {
      console.error("[subjectRegister timing]", err);
    }
  }

  let classLine = "";
  try {
    const codes = await departmentCodes(db, collegeRef.id);
    classLine = receiptClassLine(year, courseName, codeOf(codes, section.department), section.department);
  } catch (err) {
    console.error("[subjectRegister classLine]", err);
    classLine = receiptClassLine(year, courseName, undefined, section.department);
  }
  // A section named after its branch ("CSBS" in I B.Tech. CSBS) is not repeated: "I B.Tech. CSBS", not "... CSBS - CSBS".
  const repeats = !!classLine && classLine.toUpperCase().split(/\s+/).includes(section.name.trim().toUpperCase());
  if (section.name && !repeats) classLine = classLine ? `${classLine} - ${section.name}` : section.name;

  const meta: RegisterMeta = {
    facultyName: a.facultyName ?? batch?.facultyName ?? "",
    courseName, year, semester, academicYear, classLine,
    semesterLabel: registerSemesterLabel(year, semester),
  };

  let assessment: Assessment | null = null;
  let components: ExamConfigComponent[] = [];
  try {
    const resolved = await resolveExamConfigForBatch(db, collegeRef, {
      assignmentId: args.assignmentId, subjectId: args.subjectId, courseId: courseId ?? undefined, year: year ?? undefined,
    });
    components = [...(resolved?.config.components ?? [])].filter((c) => c.isActive).sort((x, y) => x.order - y.order);
    const locks = (batch as { examCellLocks?: Record<string, unknown> } | null)?.examCellLocks ?? {};
    const shows = (cid: string) => batch?.status === "SUBMITTED" || !!locks[cid];
    const marks: Assessment["marks"] = {};
    for (const e of batch?.entries ?? []) {
      const mine: Record<string, number | null> = {};
      for (const c of components) {
        const v = e.componentMarks?.[c.id];
        mine[c.id] = shows(c.id) && typeof v === "number" ? v : null;
      }
      marks[e.studentId] = mine;
    }
    assessment = components.length > 0
      ? { components: components.map((c) => ({ id: c.id, name: c.name, maxMarks: typeof c.maxMarks === "number" ? c.maxMarks : null })), marks }
      : null;
  } catch (err) {
    console.error("[subjectRegister assessment]", err);
  }

  // Mid 1 / Mid 2 / CIE before the internal marks - left out when an internal-marks component already carries it.
  const { extra, notes } = await loadMidAndCie(db, collegeRef.id, {
    assignmentId: args.assignmentId, subjectId: args.subjectId,
    linkedMids: new Set(components.flatMap((c) => (typeof c.midNumber === "number" ? [c.midNumber] : []))),
    cieLinked: components.some((c) => c.cea),
  });
  if (extra.length > 0) {
    assessment = { ...(assessment ?? { components: [], marks: {} }), extra, notes };
  }
  return { meta, assessment };
}

/**
 * The Assessment page's Mid and CIE columns (printed before the internal marks, never added into Total):
 *   Mid n - when the college has the Faculty Mid Marks page on and the subject is a Mid subject (theory, in the teaching
 *           load), one column per Mid of the college (`midCount`); marks only from the section's FROZEN sheet
 *           (`midMarksSheets/{assignmentId}__m{n}`), the paper's total out of its own marks, AB for absent.
 *   CIE   - when CIE is on for the subject's course + regulation and it has a plan: the SUBMITTED units added up, out of
 *           planned units x marks per unit.
 * Reads: the Mid settings + the subject (+ the Mid sheets); the CIE plan / settings + the unit sheets. Anything
 * unreadable leaves the column out - the register never fails on it.
 */
export async function loadMidAndCie(
  db: Firestore,
  collegeId: string,
  args: { assignmentId: string; subjectId: string; linkedMids: Set<number>; cieLinked: boolean },
): Promise<{ extra: AssessmentExtraColumn[]; notes: string[] }> {
  const extra: AssessmentExtraColumn[] = [];
  const notes: string[] = [];
  const college = db.collection("colleges").doc(collegeId);
  try {
    const [settings, subjectSnap] = await Promise.all([loadMidSettings(db, collegeId), college.collection("subjects").doc(args.subjectId).get()]);
    const subject = subjectSnap.exists ? (subjectSnap.data() as { type?: string; isNonTeachingLoad?: boolean }) : null;
    const mids = settings.midMarksPage && isMidBankSubject(subject)
      ? Array.from({ length: Math.min(settings.midCount, 4) }, (_, k) => k + 1).filter((m) => !args.linkedMids.has(m))
      : [];
    if (mids.length > 0) {
      const snaps = await db.getAll(...mids.map((m) => college.collection("midMarksSheets").doc(midMarksSheetId(args.assignmentId, m))));
      const sheets = snaps.map((d) => (d.exists ? (d.data() as MidMarksSheet) : null));
      // A Mid not written yet takes the paper marks of one that was, so its header still reads "Mid 2 (25)".
      const known = sheets.find((x) => typeof x?.sheet?.paperMax === "number")?.sheet.paperMax ?? null;
      mids.forEach((m, k) => extra.push(midColumn(m, sheets[k], known)));
    }
  } catch (err) {
    console.error("[subjectRegister mids]", err);
  }
  if (!args.cieLinked) {
    try {
      const ps = await planAndSettings(db, collegeId, args.subjectId);
      const units = (ps?.plan.units ?? []).map((u) => u.unit);
      if (ps && units.length > 0) {
        const snaps = await db.getAll(...units.map((u) => ceaMarksCol(db, collegeId).doc(ceaSheetId(args.assignmentId, u))));
        const sheets = snaps.filter((d) => d.exists).map((d) => d.data() as CeaMarksSheet);
        const { column, note } = cieColumn(units, ps.settings.unitMarks, sheets);
        extra.push(column);
        notes.push(note);
      }
    } catch (err) {
      console.error("[subjectRegister cie]", err);
    }
  }
  return { extra, notes };
}

/**
 * The Mid-wise sheets a section's register offers (registerMids.ts): the Exam Cell's Mid Timetable plans of the
 * section's course + year (`midExamPlans`, matched by `courseIds`) against the course-year's Semester Dates. A plan
 * whose semester has no Semester Start is left out. Reads: the plans of the course (one query) + the timing (1-3).
 * Anything unreadable gives no Mid choices - the register's own dates still work.
 */
export async function loadRegisterMids(db: Firestore, collegeId: string, section: { courseId?: string; year?: number | null }): Promise<MidRange[]> {
  if (!section.courseId || !section.year) return [];
  try {
    const [plansSnap, timing] = await Promise.all([
      db.collection("colleges").doc(collegeId).collection("midExamPlans").where("courseIds", "array-contains", section.courseId)
        .select("year", "semester", "midNumber", "days", "from", "to").get(),
      loadEffectiveTiming(db, collegeId, section.courseId, section.year),
    ]);
    const starts = new Map(fromStored(timing?.semesters as never).map((s) => [s.semester, s.start]));
    const bySemester = new Map<number, MidExamDays[]>();
    for (const d of plansSnap.docs) {
      const v = d.data() as MidExamDays & { year?: number; semester?: number };
      if (v.year !== section.year || typeof v.semester !== "number") continue;
      bySemester.set(v.semester, [...(bySemester.get(v.semester) ?? []), v]);
    }
    return [...bySemester.entries()].sort(([a], [b]) => a - b)
      .flatMap(([sem, plans]) => (starts.get(sem) ? midRanges(sem, starts.get(sem) as string, plans) : []));
  } catch (err) {
    console.error("[subjectRegister mids]", err);
    return [];
  }
}

/**
 * The brought-forward totals of one subject laid out as dated classes (bfSpread.ts): the teaching assignment's own
 * timetable periods on the section's class days of `period` (holidays, Sundays, breaks and the Mid exam days `skip`
 * left out). Null when the timetable can't hold that many classes - the register then keeps the B/F column.
 * Reads: the section's timetable slots (1 query) + the college calendar for the period (5 small reads).
 */
export async function loadBfSpread(
  db: Firestore,
  collegeId: string,
  args: { sectionId: string; assignmentId: string; section: { year?: number; department?: string; secondaryDepartments?: string[] };
    period: { from: string; to: string }; examDays: (date: string) => boolean; students: BfStudent[] },
): Promise<Spread | null> {
  try {
    const college = db.collection("colleges").doc(collegeId);
    const [slotSnap, calendar] = await Promise.all([
      college.collection("timetableSlots").where("sectionId", "==", args.sectionId).select("assignmentId", "day", "periodNumber").get(),
      loadClassCalendar(db, collegeId, args.period.from, args.period.to),
    ]);
    const byDay = new Map<string, number[]>();
    for (const d of slotSnap.docs) {
      const v = d.data() as { assignmentId?: string; day?: string; periodNumber?: number };
      if (v.assignmentId !== args.assignmentId || !v.day || typeof v.periodNumber !== "number") continue;
      byDay.set(v.day, [...(byDay.get(v.day) ?? []), v.periodNumber]);
    }
    if (byDay.size === 0) return null;
    const who = classScopeOf(args.section);
    const days: string[] = [];
    for (let t = Date.parse(`${args.period.from}T00:00:00Z`); t <= Date.parse(`${args.period.to}T00:00:00Z`) && days.length < 400; t += 86_400_000) {
      const dateISO = new Date(t).toISOString().slice(0, 10);
      if (noClassReason({ dateISO, ...calendar, who }) === null) days.push(dateISO);
    }
    const cands = candidateSlots(days, byDay, (d) => timetableDayFor(d, calendar.compensatory), args.examDays);
    return spreadBroughtForward(cands, args.students);
  } catch (err) {
    console.error("[subjectRegister bfSpread]", err);
    return null;
  }
}
