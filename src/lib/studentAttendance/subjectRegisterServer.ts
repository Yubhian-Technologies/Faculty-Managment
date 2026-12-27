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
import { cieColumn, midColumn, midGroupLabel, midPartColumns, type Assessment, type AssessmentColumn, type AssessmentGroup, type ExtraMark } from "@/lib/studentAttendance/subjectRegisterBook";
import { internalTotal, midCombineFormula, ruleOf } from "@/lib/exams/midCombine";
import { scaleToComponent } from "@/lib/exams/questionMarks";
import { partMarks } from "@/lib/midMarks/sheet";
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
  // A section named after its branch is not repeated: "I B.Tech. CSBS", not "... CSBS - CSBS" - also when the code
  // carries punctuation the section name doesn't ("CS&BS" and "CSBS"), so letters and digits are compared.
  const bare = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const repeats = !!classLine && !!bare(section.name) && classLine.split(/\s+/).some((t) => bare(t) === bare(section.name));
  if (section.name && !repeats) classLine = classLine ? `${classLine} - ${section.name}` : section.name;

  const meta: RegisterMeta = {
    facultyName: a.facultyName ?? batch?.facultyName ?? "",
    courseName, year, semester, academicYear, classLine,
    semesterLabel: registerSemesterLabel(year, semester),
  };

  const assessment = await loadAssessment(db, collegeRef, {
    assignmentId: args.assignmentId, subjectId: args.subjectId, courseId, year, batch,
  });
  return { meta, assessment };
}

type MidSheetDoc = Pick<MidMarksSheet, "status" | "sheet" | "entries">;

/** Each student's Mid marks off a FROZEN sheet: the paper total (AB = absent) and each part's marks. */
function frozenMid(sheet: MidSheetDoc | null) {
  const total: Record<string, ExtraMark> = {};
  const parts: Record<string, Record<string, ExtraMark>> = {};
  if (sheet?.status !== "FROZEN") return { total, parts };
  for (const e of sheet.entries ?? []) {
    total[e.studentId] = e.absent ? "AB" : typeof e.total === "number" ? e.total : null;
    if (sheet.sheet?.source === "FORMAT") parts[e.studentId] = partMarks(sheet.sheet, e);
  }
  return { total, parts };
}

/**
 * The Assessment page, laid out from the Exam Cell's internal marks setup of the subject (`resolveExamConfigForBatch`:
 * its marks category, else the course + year + Theory / Lab configuration) - see subjectRegisterBook.ts:
 *   - each active component in order; a component taken from Mid n (`midNumber`, or Mid I / Mid II of the
 *     Best x 0.8 + Least x 0.2 pair) is a group MID-n: that Mid's parts from the section's FROZEN Mid sheet (a Mid exam
 *     format sheet), then the component. A component's marks = the internal marks sheet's (`internalExamMarks/
 *     {assignmentId}`), printed once SUBMITTED or for a component the Exam Cell locked; a Mid component with none yet
 *     takes the frozen Mid sheet's total scaled to it (AB = absent).
 *   - Internal (theory) / Total Marks (lab) by the setup's rule (`internalTotal`), External (theory) blank.
 * No setup: Mid n columns (a Mid subject, with the Faculty Mid Marks page on or a Mid sheet of the class) and CIE (a
 * CIE plan) from the sheets, then one blank Internal Marks column. Anything unreadable leaves that part blank - the register never fails on it.
 */
export async function loadAssessment(
  db: Firestore,
  collegeRef: DocumentReference,
  args: { assignmentId: string; subjectId: string; courseId: string | null; year: number | null; batch: InternalExamMarksBatch | null },
): Promise<Assessment | null> {
  const college = db.collection("colleges").doc(collegeRef.id);
  const sheetsOf = async (mids: number[]) => {
    if (mids.length === 0) return new Map<number, MidSheetDoc | null>();
    const snaps = await db.getAll(...mids.map((m) => college.collection("midMarksSheets").doc(midMarksSheetId(args.assignmentId, m))));
    return new Map(mids.map((m, k) => [m, snaps[k].exists ? (snaps[k].data() as MidSheetDoc) : null]));
  };
  // A Mid not written yet is laid out like one that was (its parts blank), so MID-II reads D2 / Q2 / CA2 as MID-I does.
  const shapeOf = (sheets: Map<number, MidSheetDoc | null>, m: number): MidSheetDoc | null => {
    const own = sheets.get(m) ?? null;
    if (own) return own;
    const model = [...sheets.values()].find((x) => x?.sheet?.source === "FORMAT");
    return model ? { status: "DRAFT", sheet: model.sheet, entries: [] } : null;
  };
  try {
    const resolved = await resolveExamConfigForBatch(db, collegeRef, {
      assignmentId: args.assignmentId, subjectId: args.subjectId, courseId: args.courseId ?? undefined, year: args.year ?? undefined,
    });
    const config = resolved?.config ?? null;
    const components = [...(config?.components ?? [])].filter((c) => c.isActive).sort((x, y) => x.order - y.order);
    if (config && components.length > 0) {
      const { batch } = args;
      const locks = (batch as { examCellLocks?: Record<string, unknown> } | null)?.examCellLocks ?? {};
      const shows = (cid: string) => batch?.status === "SUBMITTED" || !!locks[cid];
      const byStudent = new Map((batch?.entries ?? []).map((e) => [e.studentId, e]));
      const midOf = (c: ExamConfigComponent) => c.midNumber ?? (ruleOf(config.midCombine) === "BEST_80_20" ? c.combineAs : undefined);
      const sheets = await sheetsOf([...new Set(components.flatMap((c) => (midOf(c) ? [midOf(c)!] : [])))]);

      const groups: AssessmentGroup[] = [];
      const valueOf = new Map<string, Record<string, ExtraMark>>();
      for (const c of components) {
        const values: Record<string, ExtraMark> = {};
        for (const [sid, e] of byStudent) {
          const v = e.componentMarks?.[c.id];
          if (shows(c.id) && typeof v === "number") values[sid] = (e as { absentIn?: Record<string, boolean> }).absentIn?.[c.id] ? "AB" : v;
        }
        const mid = midOf(c);
        const sheet = mid ? sheets.get(mid) ?? null : null;
        const fromSheet = frozenMid(sheet);
        if (mid && sheet?.status === "FROZEN") {
          const paperMax = sheet.sheet?.paperMax ?? 0;
          for (const [sid, t] of Object.entries(fromSheet.total)) {
            if (values[sid] != null) continue;
            values[sid] = t === "AB" ? "AB" : typeof t === "number" && paperMax > 0 ? scaleToComponent(t, paperMax, c.maxMarks) : t;
          }
        }
        valueOf.set(c.id, values);
        const column: AssessmentColumn = { id: c.id, name: c.name, maxMarks: c.maxMarks, values };
        groups.push(mid
          ? { label: midGroupLabel(mid), columns: [...midPartColumns(mid, shapeOf(sheets, mid), fromSheet.parts), column] }
          : { label: null, columns: [column] });
      }
      const kind: Assessment["kind"] = config.examType === "LAB" ? "LAB" : "THEORY";
      const totals: Record<string, number | null> = {};
      const students = new Set([...byStudent.keys(), ...[...valueOf.values()].flatMap((v) => Object.keys(v))]);
      for (const sid of students) {
        totals[sid] = internalTotal(components, config.midCombine, (c) => {
          const v = valueOf.get(c.id)?.[sid];
          return v === "AB" ? 0 : v ?? null;
        });
      }
      const notes = [...sheets.values()].some((x) => x?.status === "FROZEN") ? ["Mid marks from the frozen Mid sheets (AB = absent)"] : [];
      return {
        kind, groups,
        total: { name: kind === "LAB" ? "Total Marks" : "Internal", maxMarks: config.internalMaxMarks ?? null, formula: midCombineFormula(components, config.midCombine), values: totals },
        external: kind === "THEORY" && config.externalMaxMarks > 0 ? { maxMarks: config.externalMaxMarks } : null,
        notes,
      };
    }
  } catch (err) {
    console.error("[subjectRegister assessment]", err);
  }

  // No internal marks setup: the Mid / CIE columns from the sheets, then one Internal Marks column to fill by hand.
  const groups: AssessmentGroup[] = [];
  const notes: string[] = [];
  let kind: Assessment["kind"] = "THEORY";
  try {
    const [settings, subjectSnap] = await Promise.all([loadMidSettings(db, collegeRef.id), college.collection("subjects").doc(args.subjectId).get()]);
    const subject = subjectSnap.exists ? (subjectSnap.data() as { type?: string; isNonTeachingLoad?: boolean }) : null;
    if (subject?.type && subject.type !== "THEORY") kind = "LAB";
    // Every Mid of the college once the Faculty Mid Marks page is on, or once the Exam Cell put a Mid sheet in for this
    // class (VWU uploads the Mid files with the page off); a Mid not written yet shows blank.
    const all = isMidBankSubject(subject) ? Array.from({ length: Math.min(settings.midCount, 4) }, (_, k) => k + 1) : [];
    const sheets = await sheetsOf(all);
    const mids = settings.midMarksPage || [...sheets.values()].some(Boolean) ? all : [];
    // A Mid not written yet takes the paper marks of one that was, so its header still reads "Mid 2 (25)".
    const known = [...sheets.values()].find((x) => typeof x?.sheet?.paperMax === "number")?.sheet.paperMax ?? null;
    for (const m of mids) {
      const sheet = sheets.get(m) ?? null;
      const column = midColumn(m, sheet, known);
      const parts = midPartColumns(m, shapeOf(sheets, m), frozenMid(sheet).parts);
      groups.push(parts.length > 0 ? { label: midGroupLabel(m), columns: [...parts, column] } : { label: null, columns: [column] });
    }
    if (mids.length > 0) notes.push("Mid marks from the frozen Mid sheets (AB = absent)");
  } catch (err) {
    console.error("[subjectRegister mids]", err);
  }
  try {
    const ps = await planAndSettings(db, collegeRef.id, args.subjectId);
    const units = (ps?.plan.units ?? []).map((u) => u.unit);
    if (ps && units.length > 0) {
      const snaps = await db.getAll(...units.map((u) => ceaMarksCol(db, collegeRef.id).doc(ceaSheetId(args.assignmentId, u))));
      const { column, note } = cieColumn(units, ps.settings.unitMarks, snaps.filter((d) => d.exists).map((d) => d.data() as CeaMarksSheet));
      groups.push({ label: null, columns: [column] });
      notes.push(note);
    }
  } catch (err) {
    console.error("[subjectRegister cie]", err);
  }
  groups.push({ label: null, columns: [{ id: "internal", name: "Internal Marks", maxMarks: null, values: {} }] });
  return { kind, groups, total: null, external: null, notes };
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
