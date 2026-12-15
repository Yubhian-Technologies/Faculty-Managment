// Deep checks for the section entries kept in the fleet-wide cache (sectionCore, sectionToday). A cached value is only data some
// earlier request wrote, but it crosses JSON and a shared store, so a reader does not trust it: every element the routes read is
// checked, and an entry that fails any check is not used - the route reads Firestore instead and the next write replaces it.
// A Timestamp is accepted in either form (a Timestamp, or the { _seconds, _nanoseconds } it becomes in JSON).

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const optStr = (v: unknown) => v === undefined || v === null || typeof v === "string";
const optNum = (v: unknown) => v === undefined || v === null || (typeof v === "number" && Number.isFinite(v));
const optBool = (v: unknown) => v === undefined || v === null || typeof v === "boolean";
const stamp = (v: unknown) =>
  v === undefined || v === null
  || (isObj(v) && ((typeof v._seconds === "number" && typeof v._nanoseconds === "number") || typeof (v as { toDate?: unknown }).toDate === "function"));
const everyOf = (v: unknown, check: (x: unknown) => boolean): boolean => Array.isArray(v) && v.every((x) => check(x));

export const isSlotShape = (s: unknown): boolean =>
  isObj(s) && typeof s.id === "string" && typeof s.day === "string" && typeof s.periodNumber === "number" && Number.isFinite(s.periodNumber)
  && optStr(s.sectionId) && optStr(s.subjectId) && optStr(s.subjectName) && optStr(s.facultyId) && optStr(s.facultyName)
  && optStr(s.classroom) && optStr(s.labBatch) && optStr(s.academicYear) && optStr(s.activeFrom) && optStr(s.activeTo)
  && optNum(s.semester) && optNum(s.midScope) && optBool(s.batchPinned);

export const isSubjectShape = (s: unknown): boolean =>
  isObj(s) && typeof s.id === "string" && optStr(s.code) && optStr(s.shortCode) && optStr(s.name) && optStr(s.type);

const stringMap = (v: unknown) => v === undefined || v === null || (isObj(v) && Object.values(v).every((x) => typeof x === "string"));
const nestedStringMap = (v: unknown) => v === undefined || v === null || (isObj(v) && Object.values(v).every(stringMap));

/** A saved lab-batch setting document (possibly a legacy one: every field but the id is optional). */
export const isLabSettingShape = (s: unknown): boolean =>
  isObj(s) && typeof s.id === "string" && optBool(s.batchWise) && stringMap(s.batchByFaculty) && stringMap(s.batchByPeriod) && nestedStringMap(s.batchByPeriodFaculty);

/** One `[id, mode]` pair of the lab modes a today entry stores. */
export const isLabModeEntry = (e: unknown): boolean =>
  Array.isArray(e) && e.length === 2 && typeof e[0] === "string" && isObj(e[1]) && typeof e[1].batchWise === "boolean"
  && isObj(e[1].batchByFaculty) && stringMap(e[1].batchByFaculty) && stringMap(e[1].batchByPeriod) && nestedStringMap(e[1].batchByPeriodFaculty);

export const isCourseShape = (c: unknown): boolean => c === null || (isObj(c) && typeof c.id === "string" && optStr(c.name) && optStr(c.code));

const isSemesterShape = (s: unknown) =>
  isObj(s) && typeof s.semester === "number" && Number.isFinite(s.semester) && stamp(s.startDate) && stamp(s.endDate) && stamp(s.classWorkStart) && stamp(s.classWorkEnd);
const isPeriodShape = (p: unknown) => isObj(p) && typeof p.period === "number" && typeof p.startTime === "string" && typeof p.endTime === "string";
const isBreakShape = (b: unknown) => isObj(b) && typeof b.afterPeriod === "number" && (b.durationMinutes === undefined || typeof b.durationMinutes === "number");

/** The fields of a course-year timing the student views read: the period grid and the semester dates. */
export const isTimingShape = (t: unknown): boolean =>
  t === null || (isObj(t) && typeof t.numberOfPeriods === "number" && Number.isFinite(t.numberOfPeriods)
    && optStr(t.collegeStartTime) && optNum(t.periodDurationMinutes)
    && (t.periods === undefined || everyOf(t.periods, isPeriodShape))
    && (t.semesters === undefined || everyOf(t.semesters, isSemesterShape))
    && (t.shortBreaks === undefined || everyOf(t.shortBreaks, isBreakShape))
    && (t.lunchBreak === undefined || t.lunchBreak === null || isBreakShape(t.lunchBreak)));

export const allSlots = (v: unknown) => everyOf(v, isSlotShape);
export const allSubjects = (v: unknown) => everyOf(v, isSubjectShape);
export const allLabSettings = (v: unknown) => everyOf(v, isLabSettingShape);
export const allLabModeEntries = (v: unknown) => everyOf(v, isLabModeEntry);
export const allStrings = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");
export const isStringMap = (v: unknown) => isObj(v) && Object.values(v).every((x) => typeof x === "string");
