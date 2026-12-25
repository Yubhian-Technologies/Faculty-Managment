import { loadSectionBroughtForward, withBfTotals, type BfRecord } from "@/lib/studentAttendance/broughtForward";
import type { Firestore } from "firebase-admin/firestore";
import { istDateKey, istDayOfWeek, istTimeHHMM } from "@/lib/attendance/istTime";
import { scopedSections, type ScopedSection } from "@/lib/dashboard/hodDashboardServer";
import { loadEffectiveTiming, matchesCurrentSemester, resolveCurrentSemester, SEMESTERS_ENDED } from "@/lib/college/semester";
import { loadAcademicYearConfig, sessionInAcademicYear, windowForAcademicYear } from "@/lib/studentAttendance/academicYearWindow";
import { fetchSectionStudents } from "@/lib/students/sectionRoster";
import { effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import { indexDashSessions, studentFigures, addDays, type DashSession } from "@/lib/studentAttendance/dashboard";
import { toDate } from "@/lib/utils";
import { getBatch, TreeexError } from "./treeex";
import { makeBudget, queueRun, refreshRun, sendQueued, summarizeRun, type SendBudget } from "./singleSend";
import {
  absenceStreak, absentPeriodLine, inAudience, type Audience, absentToday, buildVariables, classLabelOf, classSectionOf, classShortOf, cleanTemplates, degreeShort, dmyOf, dueNow, MESSAGE_KINDS, pctNumber, previousMonth, readCollegeSettings, recipientNumbers,
  type AbsentSession, type CollegeWhatsappSettings, type ContactFields, type MessageKind, type TemplateSetting, type TemplateSettings,
} from "./rules";
import type { StudentAttendanceSession, StudentRecord } from "@/types";

// Automatic WhatsApp messages to parents (lib/whatsapp/rules.ts for the rules, treeex.ts for the API).
// Every 15 minutes the cron (api/cron/whatsapp) runs each college's messages that are due: one run per college per
// message per day (per month for the statement), its messages stored per student and sent ONE BY ONE with the
// template's Template ID + Channel ID (lib/whatsapp/singleSend.ts; each with its own saved Idempotency-Key, paced
// under Treeex's limit, carried over to the next tick when the time is up). Later ticks read each message's status
// (Treeex has no webhooks) until every one is delivered / read / failed; the College Admin may retry failed ones.
// Runs sent earlier as one Treeex batch (mode absent, batchId) are still read with getBatch until they close.

type Db = Firestore;
export const templatesRef = (db: Db) => db.collection("systemSettings").doc("whatsapp");
export const collegeSettingsRef = (db: Db, c: string) => db.collection("colleges").doc(c).collection("settings").doc("whatsappMessages");
export const runsCol = (db: Db, c: string) => db.collection("colleges").doc(c).collection("whatsappRuns");
/** Who each run messaged, one doc per class (department + year + section): the HOD's WhatsApp dashboard reads its own
 *  classes by `deptMonth` ("{department}|{YYYY-MM}", a single-field "in" query - no composite index). */
export const runGroupsCol = (db: Db, c: string) => db.collection("colleges").doc(c).collection("whatsappRunGroups");
export const groupKey = (g: { department: string; year: number; section: string }) => `${g.department}|${g.year}|${g.section}`;
const maskTo = (to: string) => to.replace(/\d(?=\d{4})/g, "X");

export async function writeRunGroups(db: Db, collegeId: string, runId: string, kind: MessageKind, date: string, planned: Planned[]): Promise<void> {
  const groups = new Map<string, { department: string; year: number; section: string; students: Map<string, { studentId: string; name: string; rollNumber: string; to: string[] }> }>();
  for (const p of planned) {
    if (!p.group) continue;
    const k = groupKey(p.group);
    const g = groups.get(k) ?? { ...p.group, students: new Map() };
    const st = g.students.get(p.studentId) ?? { studentId: p.studentId, name: p.name, rollNumber: p.rollNumber, to: [] };
    st.to.push(maskTo(p.to));
    g.students.set(p.studentId, st);
    groups.set(k, g);
  }
  const month = date.slice(0, 7);
  const entries = [...groups.entries()];
  for (const part of chunk(entries, 400)) {
    const b = db.batch();
    for (const [k, g] of part) {
      b.set(runGroupsCol(db, collegeId).doc(`${runId}__${k.replace(/[/]/g, "_")}`), {
        runId, kind, date, department: g.department, year: g.year, section: g.section, deptMonth: `${g.department}|${month}`,
        count: g.students.size, students: [...g.students.values()],
      });
    }
    await b.commit();
  }
}

export async function loadTemplates(db: Db): Promise<TemplateSettings> {
  const r = cleanTemplates((await templatesRef(db).get()).data()?.templates);
  return r.ok ? r.value : {};
}

/** A college's own templates (Super Admin > WhatsApp Templates > the college): colleges/{c}/settings/whatsappTemplates. */
export const collegeTemplatesRef = (db: Db, c: string) => db.collection("colleges").doc(c).collection("settings").doc("whatsappTemplates");
export async function loadCollegeTemplates(db: Db, collegeId: string): Promise<TemplateSettings> {
  const r = cleanTemplates((await collegeTemplatesRef(db, collegeId).get()).data()?.templates);
  return r.ok ? r.value : {};
}
/** What a college sends: its own template for a message, else the group default (the older all-colleges setting). */
export function effectiveTemplates(own: TemplateSettings, group: TemplateSettings): TemplateSettings {
  return Object.fromEntries(MESSAGE_KINDS.filter((k) => own[k] || group[k]).map((k) => [k, own[k] ?? group[k]])) as TemplateSettings;
}
export async function loadEffectiveTemplates(db: Db, collegeId: string, group?: TemplateSettings): Promise<TemplateSettings> {
  const [own, g] = await Promise.all([loadCollegeTemplates(db, collegeId), group ? Promise.resolve(group) : loadTemplates(db)]);
  return effectiveTemplates(own, g);
}
export async function loadCollegeSettings(db: Db, collegeId: string): Promise<CollegeWhatsappSettings> {
  return readCollegeSettings((await collegeSettingsRef(db, collegeId).get()).data());
}

export interface Planned {
  studentId: string; name: string; rollNumber: string; to: string; variables: string[];
  /** The student's class (department + year + section) - for the HOD's view of who was messaged. */
  group?: { department: string; year: number; section: string };
}
const groupOf = (s: Pick<StudentRecord, "department" | "year" | "section">) => ({ department: String(s.department ?? ""), year: Number(s.year) || 0, section: String(s.section ?? "") });
export interface RunRow {
  id: string; kind: MessageKind; date: string; status: "SENDING" | "SENT" | "FAILED" | "NOTHING_TO_SEND";
  recipients: number; students: number; noNumber: number; batchId?: string;
  /** The students who had no parent number (absent on runs saved before it was recorded). */
  noNumberStudentIds?: string[]; batchStatus?: string; counts?: Record<string, number>;
  error?: string; startedAt: string; open?: boolean; retriedAt?: string; retriedByName?: string;
  /** SINGLE = sent one by one (singleSend.ts); absent = an older run sent as one Treeex batch. */
  mode?: "SINGLE";
}

const chunk = <T,>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const SKIP_STATUS = new Set(["DISCONTINUED", "DETAINED", "GRADUATED"]);

/**
 * "I Year B.Tech, Semester II" for a student - the programme's name and the current semester of their course-year
 * (counted within the year). Courses and timings are read once per run.
 */
export function classLabels(db: Db, collegeId: string) {
  const courses = db.collection("colleges").doc(collegeId).collection("courses").select("name", "code").get()
    .then((snap) => new Map(snap.docs.map((d) => [d.id, { name: String(d.get("name") ?? ""), code: String(d.get("code") ?? "") }])));
  const semCache = new Map<string, Promise<number | null>>();
  const semesterInYear = (courseId: string, year: number) => {
    const k = `${courseId}|${year}`;
    if (!semCache.has(k)) semCache.set(k, loadEffectiveTiming(db, collegeId, courseId, year).then((t) => {
      const cur = resolveCurrentSemester(t, new Date());
      if (cur == null || cur === SEMESTERS_ENDED) return null;
      const list = (t?.semesters ?? []).map((x) => x.semester).sort((a, b) => a - b);
      const i = list.indexOf(cur);
      return i >= 0 ? i + 1 : null;
    }).catch(() => null));
    return semCache.get(k)!;
  };
  /** The class values for a student: classLabel ("I Year Bachelor of Technology, Semester I"), classShort
   *  ("I B.Tech-I Sem.") and classSection ("I B.Tech-I Sem.- CSE-A"). */
  return async (st: Pick<StudentRecord, "courseId" | "year" | "course">, section: string) => {
    const year = Number(st.year) || 0;
    const course = st.courseId ? (await courses).get(st.courseId) : undefined;
    const name = course?.name || String(st.course ?? "");
    const sem = st.courseId && year ? await semesterInYear(st.courseId, year) : null;
    const classShort = classShortOf(year, degreeShort(course?.code ?? "", name), sem);
    return { classLabel: classLabelOf(year, name, sem), classShort, classSection: classSectionOf(classShort, section), degree: degreeShort(course?.code ?? "", name), semesterInYear: sem };
  };
}
export const sectionOf = (s: Pick<StudentRecord, "department" | "section">) => s.section || s.department || "";

async function collegeName(db: Db, collegeId: string) {
  return String((await db.collection("colleges").doc(collegeId).get()).data()?.name ?? "");
}

/** Absent today: every student absent for at least N periods of today's posted (SUBMITTED) classes. With no
 *  template it stops after counting (no message text built) - used to list the students who had no parent number. */
async function planAbsent(db: Db, collegeId: string, t: TemplateSetting | null, s: CollegeWhatsappSettings, date: string) {
  const college = db.collection("colleges").doc(collegeId);
  const snap = await college.collection("studentAttendance").where("date", "==", date).where("status", "==", "SUBMITTED")
    .select("periodNumber", "subjectName", "entries").get();
  const sessions: AbsentSession[] = snap.docs.map((d) => {
    const r = d.data() as Pick<StudentAttendanceSession, "periodNumber" | "subjectName" | "entries">;
    return { periodNumber: r.periodNumber, subjectName: r.subjectName, entries: (r.entries ?? []).map((e) => ({ studentId: e.studentId, status: e.status ?? null })) };
  });
  const absent = absentToday(sessions, s.ABSENT_TODAY.minAbsentPeriods ?? 1);
  const name = await collegeName(db, collegeId);
  const labelOf = classLabels(db, collegeId);
  const planned: Planned[] = [];
  let noNumber = 0, students = 0;
  const noNumberIds: string[] = [];
  for (const ids of chunk([...absent.keys()], 300)) {
    const docs = await db.getAll(...ids.map((id) => college.collection("students").doc(id)));
    for (const d of docs) {
      if (!d.exists) continue;
      const stu = d.data() as StudentRecord & ContactFields;
      if (SKIP_STATUS.has(String(stu.status))) continue;
      // The College Admin's "Send To" (course / year / department; the student's secondary department counts too).
      if (!inAudience(s.ABSENT_TODAY.audience, { course: (stu as { course?: string }).course ?? null, year: stu.year, departments: [stu.department, (stu as { secondaryDepartment?: string }).secondaryDepartment] })) continue;
      const a = absent.get(d.id)!;
      students += 1;
      const to = recipientNumbers(stu, s.recipients);
      if (!to.length) { noNumber += 1; noNumberIds.push(d.id); continue; }
      if (!t) continue;
      const variables = buildVariables(t.variables, {
        studentName: stu.name, regdNo: stu.rollNumber, ...(await labelOf(stu, sectionOf(stu))), section: sectionOf(stu),
        absentCount: a.absent, date: dmyOf(date), absentPeriodList: absentPeriodLine(a.periods),
        absentPeriods: `${a.absent} of ${a.held}`, absentSubjects: a.subjects.join(", "), collegeName: name,
      });
      for (const n of to) planned.push({ studentId: d.id, name: stu.name, rollNumber: stu.rollNumber, to: n, variables, group: groupOf(stu) });
    }
  }
  return { planned, students, noNumber, noNumberIds };
}

type SectionDay = {
  sec: ScopedSection; indexed: ReturnType<typeof indexDashSessions>; list: DashSession[];
  roster: (StudentRecord & { id: string })[]; semesterFrom: string; current: number | null;
  /** Brought-forward attendance of the section's students (lib/studentAttendance/broughtForward.ts). */
  bf: Map<string, BfRecord[]>;
};

/**
 * Each section's current semester (as on `onDate`) - its start date, its SUBMITTED classes from `from` (default the
 * semester's start) to `to`, and its roster - the same counting as the reports. A course-year whose semesters have all
 * ended (no next one set) is skipped: there is no current semester to measure. `semesterOnly` keeps only the current
 * semester's classes (the monthly statement's month reads every class of the month).
 */
async function eachSection(db: Db, collegeId: string, w: { onDate: string; to: string; from?: (semesterFrom: string) => string; semesterOnly?: boolean; audience?: Audience }, fn: (d: SectionDay) => void) {
  const college = db.collection("colleges").doc(collegeId);
  const { sections: all } = await scopedSections(db, collegeId, { kind: "college" });
  // The College Admin's "Send To" for this message (course / year / department): only those classes.
  const courseName = w.audience?.courses.length
    ? new Map((await college.collection("courses").select("name").get()).docs.map((d) => [d.id, String(d.get("name") ?? "")]))
    : null;
  const sections = all.filter((sec) => inAudience(w.audience, { course: courseName?.get(sec.courseId) ?? null, year: sec.year, departments: [sec.department] }));
  const cfg = await loadAcademicYearConfig(db, collegeId);
  const window = windowForAcademicYear(cfg.currentLabel, cfg);
  for (const group of chunk(sections, 10)) {
    await Promise.all(group.map(async (sec) => {
      const timing = await loadEffectiveTiming(db, collegeId, sec.courseId, sec.year).catch(() => null);
      const current = resolveCurrentSemester(timing, new Date(`${w.onDate}T12:00:00+05:30`));
      if (current === SEMESTERS_ENDED) return;
      const startRaw = timing?.semesters?.find((x) => x.semester === current)?.startDate;
      const start = startRaw ? toDate(startRaw) : null;
      const semesterFrom = start ? istDateKey(start) : window?.from ?? addDays(w.to, -120);
      const from = w.from ? w.from(semesterFrom) : semesterFrom;
      const [snap, roster] = await Promise.all([
        college.collection("studentAttendance").where("sectionId", "==", sec.id).where("status", "==", "SUBMITTED")
          .where("date", ">=", from).where("date", "<=", w.to)
          .select("date", "periodNumber", "subjectId", "subjectName", "entries", "semester", "academicYear").get(),
        fetchSectionStudents(college, { department: sec.department, sectionName: sec.name, year: sec.year, courseId: sec.courseId }),
      ]);
      const list: DashSession[] = snap.docs.map((d) => d.data() as StudentAttendanceSession)
        .filter((r) => (!w.semesterOnly || current == null || matchesCurrentSemester(r.semester, current)) && sessionInAcademicYear(r, window ?? null))
        .map((r) => ({ sectionId: sec.id, date: r.date, periodNumber: r.periodNumber, subjectId: r.subjectId, subjectName: r.subjectName, entries: (r.entries ?? []).map((e) => ({ studentId: e.studentId, status: e.status ?? null })), semester: r.semester ?? null } as DashSession & { semester: number | null }));
      if (!list.length) return;
      const bf = await loadSectionBroughtForward(db, collegeId, sec.id);
      fn({ sec, indexed: indexDashSessions(list), list, roster: roster as (StudentRecord & { id: string })[], semesterFrom, current, bf });
    }));
  }
}

/** Weekly low attendance: each section's current semester so far below the minimum % (roster, DOJ, on duty). */
async function planLow(db: Db, collegeId: string, t: TemplateSetting, s: CollegeWhatsappSettings, today: string) {
  const threshold = s.LOW_ATTENDANCE.threshold ?? 75;
  const name = await collegeName(db, collegeId);
  const labelOf = classLabels(db, collegeId);
  const planned: Planned[] = [];
  let noNumber = 0, students = 0;
  const noNumberIds: string[] = [];
  const work: Promise<void>[] = [];
  await eachSection(db, collegeId, { onDate: today, to: today, semesterOnly: true, audience: s.LOW_ATTENDANCE.audience }, ({ sec, indexed, roster, semesterFrom, bf }) => {
    for (const stu of roster) {
      if (SKIP_STATUS.has(String(stu.status))) continue;
      const f = withBfTotals(studentFigures(indexed, stu.id, semesterFrom, today, effectiveJoiningDate(stu)), bf.get(stu.id), { from: semesterFrom, to: today });
      if (f.pct == null || f.pct >= threshold) continue;
      students += 1;
      const to = recipientNumbers(stu as ContactFields, s.recipients);
      if (!to.length) { noNumber += 1; noNumberIds.push(stu.id); continue; }
      work.push(labelOf(stu, sectionOf(stu) || sec.label).then((label) => {
        const variables = buildVariables(t.variables, {
          studentName: stu.name, regdNo: stu.rollNumber, ...label, section: sectionOf(stu) || sec.label,
          percentNumber: pctNumber(f.pct), asOf: dmyOf(today), thresholdNumber: threshold,
          percentage: `${f.pct}%`, classesHeld: f.held, classesAttended: f.attended, threshold: `${threshold}%`, collegeName: name,
        });
        for (const n of to) planned.push({ studentId: stu.id, name: stu.name, rollNumber: stu.rollNumber, to: n, variables, group: groupOf(stu) });
      }));
    }
  });
  await Promise.all(work);
  return { planned, students, noNumber, noNumberIds };
}

export const streakAlertsCol = (db: Db, c: string) => db.collection("colleges").doc(c).collection("whatsappStreakAlerts");

/**
 * Consecutive absence: students absent whole days in a row (every marked period absent; any period present or on
 * duty ends it) for at least N class days, the run ending on their latest class day - once per streak
 * (whatsappStreakAlerts/{student}__{streak start}; the claim is written only after Treeex accepted the batch).
 */
async function planConsecutive(db: Db, collegeId: string, t: TemplateSetting, s: CollegeWhatsappSettings, today: string) {
  const need = s.CONSECUTIVE_ABSENCE.days ?? 3;
  const name = await collegeName(db, collegeId);
  const labelOf = classLabels(db, collegeId);
  const found: { stu: StudentRecord & { id: string }; sec: ScopedSection; from: string; to: string; count: number }[] = [];
  await eachSection(db, collegeId, { onDate: today, to: today, semesterOnly: true, audience: s.CONSECUTIVE_ABSENCE.audience }, ({ sec, list, roster }) => {
    const dates = [...new Set(list.map((x) => x.date))].sort();
    for (const stu of roster) {
      if (SKIP_STATUS.has(String(stu.status))) continue;
      const doj = effectiveJoiningDate(stu);
      const days = dates.map((date) => {
        if (doj && date < doj) return { date, marked: false, present: false };
        const marks = list.filter((x) => x.date === date).map((x) => x.entries.find((e) => e.studentId === stu.id)?.status ?? null).filter((m) => m != null);
        return { date, marked: marks.length > 0, present: marks.some((m) => m !== "ABSENT") };
      });
      const st = absenceStreak(days);
      if (st.count >= need && st.from && st.to) found.push({ stu, sec, from: st.from, to: st.to, count: st.count });
    }
  });
  const claims = found.length ? await db.getAll(...found.map((f) => streakAlertsCol(db, collegeId).doc(`${f.stu.id}__${f.from}`))) : [];
  const planned: Planned[] = [];
  const claimIds: string[] = [];
  let noNumber = 0, students = 0;
  const noNumberIds: string[] = [];
  for (const [i, f] of found.entries()) {
    if (claims[i]?.exists) continue; // this streak was already alerted
    students += 1;
    const to = recipientNumbers(f.stu as ContactFields, s.recipients);
    if (!to.length) { noNumber += 1; noNumberIds.push(f.stu.id); continue; }
    const variables = buildVariables(t.variables, {
      studentName: f.stu.name, regdNo: f.stu.rollNumber, ...(await labelOf(f.stu, sectionOf(f.stu) || f.sec.label)), section: sectionOf(f.stu) || f.sec.label,
      consecutiveDays: f.count, fromDate: dmyOf(f.from), toDate: dmyOf(f.to), collegeName: name,
    });
    for (const n of to) planned.push({ studentId: f.stu.id, name: f.stu.name, rollNumber: f.stu.rollNumber, to: n, variables, group: groupOf(f.stu) });
    claimIds.push(`${f.stu.id}__${f.from}`);
  }
  return { planned, students, noNumber, noNumberIds, claimIds };
}

/**
 * Monthly statement: EVERY student - the previous calendar month's classes attended / held and %, and the semester
 * so far (to the month's end) - the same counting as the reports. A student with no class held that month is skipped.
 */
async function planMonthly(db: Db, collegeId: string, t: TemplateSetting, s: CollegeWhatsappSettings, today: string) {
  const month = previousMonth(today);
  const name = await collegeName(db, collegeId);
  const labelOf = classLabels(db, collegeId);
  const planned: Planned[] = [];
  let noNumber = 0, students = 0;
  const noNumberIds: string[] = [];
  const work: Promise<void>[] = [];
  await eachSection(db, collegeId, { onDate: month.to, to: month.to, from: (semFrom) => (semFrom < month.from ? semFrom : month.from), audience: s.MONTHLY_STATEMENT.audience }, ({ sec, list, roster, semesterFrom, current, bf }) => {
    const all = indexDashSessions(list);
    const semOnly = indexDashSessions(list.filter((x) => current == null || matchesCurrentSemester((x as DashSession & { semester?: number | null }).semester ?? null, current)));
    for (const stu of roster) {
      if (SKIP_STATUS.has(String(stu.status))) continue;
      const doj = effectiveJoiningDate(stu);
      const m = withBfTotals(studentFigures(all, stu.id, month.from, month.to, doj), bf.get(stu.id), month);
      if (!m.held) continue;
      const sem = withBfTotals(studentFigures(semOnly, stu.id, semesterFrom, month.to, doj), bf.get(stu.id), { from: semesterFrom, to: month.to });
      students += 1;
      const to = recipientNumbers(stu as ContactFields, s.recipients);
      if (!to.length) { noNumber += 1; noNumberIds.push(stu.id); continue; }
      work.push(labelOf(stu, sectionOf(stu) || sec.label).then((label) => {
        const variables = buildVariables(t.variables, {
          studentName: stu.name, regdNo: stu.rollNumber, ...label, section: sectionOf(stu) || sec.label,
          monthAttended: m.attended, monthHeld: m.held, monthLabel: month.label, monthPct: pctNumber(m.pct), semesterPct: pctNumber(sem.pct), collegeName: name,
        });
        for (const n of to) planned.push({ studentId: stu.id, name: stu.name, rollNumber: stu.rollNumber, to: n, variables, group: groupOf(stu) });
      }));
    }
  });
  await Promise.all(work);
  return { planned, students, noNumber, noNumberIds };
}

/** Students of one Period-wise Absence Alert day who had no parent number - worked out again for runs saved before
 *  `noNumberStudentIds` was recorded (same reading as the run: that day's SUBMITTED classes, current settings). */
export async function absentNoNumberIds(db: Db, collegeId: string, s: CollegeWhatsappSettings, date: string): Promise<string[]> {
  return (await planAbsent(db, collegeId, null, s, date)).noNumberIds;
}

/** At most this many student ids are kept on a run (a run document stays far below Firestore's 1 MB). */
export const MAX_NO_NUMBER_IDS = 5000;

export async function planFor(db: Db, collegeId: string, kind: MessageKind, t: TemplateSetting, s: CollegeWhatsappSettings, date: string):
  Promise<{ planned: Planned[]; students: number; noNumber: number; noNumberIds: string[]; claimIds?: string[] }> {
  if (kind === "ABSENT_TODAY") return planAbsent(db, collegeId, t, s, date);
  if (kind === "CONSECUTIVE_ABSENCE") return planConsecutive(db, collegeId, t, s, date);
  if (kind === "MONTHLY_STATEMENT") return planMonthly(db, collegeId, t, s, date);
  return planLow(db, collegeId, t, s, date);
}

/** One run per message per day - per month for the monthly statement (keyed by the month it reports). */
const runKey = (kind: MessageKind, date: string) => (kind === "MONTHLY_STATEMENT" ? previousMonth(date).key : date);
const idempotencyKey = (collegeId: string, kind: MessageKind, date: string) => `WA-${collegeId}-${kind}-${runKey(kind, date)}`;

/** Starts one message kind for one college today (once): plans it, stores its messages and starts sending them one
 *  by one (the rest go on the next ticks, pollRuns). Returns what happened. */
export async function runKind(db: Db, collegeId: string, kind: MessageKind, t: TemplateSetting, s: CollegeWhatsappSettings, date: string, budget: SendBudget = makeBudget(60_000)): Promise<RunRow> {
  const runRef = runsCol(db, collegeId).doc(`${kind}__${runKey(kind, date)}`);
  const settingsRef = collegeSettingsRef(db, collegeId);
  const existing = (await runRef.get()).data() as RunRow | undefined;
  // Already planned (or done): the sending carries on in pollRuns.
  if (existing && (existing.status !== "SENDING" || existing.mode === "SINGLE")) {
    await settingsRef.set({ [kind]: { lastRunDate: date } }, { merge: true });
    return existing;
  }
  const { planned, students, noNumber, noNumberIds, claimIds } = await planFor(db, collegeId, kind, t, s, date);
  // Who had no parent number (the Principal's "Students Without a Parent Number" list); kept off the returned row.
  const missing = { noNumberStudentIds: noNumberIds.slice(0, MAX_NO_NUMBER_IDS) };
  const base = { id: runRef.id, kind, date, recipients: planned.length, students, noNumber, startedAt: existing?.startedAt ?? new Date().toISOString(), template: t.template };
  if (!planned.length) {
    const row: RunRow = { ...base, status: "NOTHING_TO_SEND" };
    await runRef.set({ ...row, ...missing });
    await settingsRef.set({ [kind]: { lastRunDate: date } }, { merge: true });
    return row;
  }
  // Marked SENDING (one by one) before the messages are stored: a crash part-way re-queues the same documents.
  await runRef.set({ ...base, ...missing, status: "SENDING", mode: "SINGLE", idempotencyKey: idempotencyKey(collegeId, kind, date), sample: planned.slice(0, 200).map((p) => ({ studentId: p.studentId, rollNumber: p.rollNumber, to: maskTo(p.to) })) });
  await queueRun(db, collegeId, runRef, planned);
  const row: RunRow = { ...base, status: "SENT", mode: "SINGLE", batchStatus: "sending", open: true, counts: { total_recipients: planned.length, queued: planned.length, sent: 0, delivered: 0, read: 0, failed: 0, pending: planned.length } };
  await runRef.set(row, { merge: true });
  await settingsRef.set({ [kind]: { lastRunDate: date } }, { merge: true });
  // Who was messaged, class by class (the HOD's dashboard). Never fails the send.
  await writeRunGroups(db, collegeId, runRef.id, kind, date, planned).catch((e) => console.error("[whatsapp/runGroups]", collegeId, runRef.id, e));
  // Consecutive absence: each streak is recorded as alerted now that its message is queued (a later run skips it).
  if (claimIds?.length) {
    for (const ids of chunk(claimIds, 400)) {
      const b = db.batch();
      for (const id of ids) b.set(streakAlertsCol(db, collegeId).doc(id), { at: new Date().toISOString(), runId: runRef.id });
      await b.commit();
    }
  }
  // Start sending right away; whatever is left goes on the next ticks.
  await sendQueued(runRef, t, budget).catch((e) => console.error("[whatsapp/sendQueued]", collegeId, runRef.id, e));
  const sum = await summarizeRun(runRef, row.startedAt);
  await runRef.update({ counts: sum.counts, batchStatus: sum.batchStatus, open: sum.open, polledAt: new Date().toISOString() });
  return { ...row, counts: sum.counts, batchStatus: sum.batchStatus, open: sum.open };
}

/** This college's runs still open: one-by-one runs send what is still queued and read the status of what is on its
 *  way; older batch runs read the batch's progress (up to 2 days old). */
export async function pollRuns(db: Db, collegeId: string, templates?: TemplateSettings, budget: SendBudget = makeBudget(60_000)): Promise<number> {
  const snap = await runsCol(db, collegeId).where("open", "==", true).limit(20).get();
  let n = 0;
  for (const d of snap.docs) {
    const r = d.data() as RunRow;
    if (r.mode === "SINGLE") {
      try {
        const t = templates?.[r.kind];
        if (t) await sendQueued(d.ref, t, budget);
        await refreshRun(d.ref, budget);
        const sum = await summarizeRun(d.ref, r.startedAt);
        await d.ref.update({ counts: sum.counts, batchStatus: sum.batchStatus, open: sum.open, polledAt: new Date().toISOString() });
        n += 1;
      } catch (err) {
        console.error("[whatsapp/pollRuns single]", collegeId, d.id, err);
      }
      continue;
    }
    if (!r.batchId) { await d.ref.update({ open: false }); continue; }
    try {
      const b = await getBatch(r.batchId);
      const done = ["completed", "failed"].includes(b.status) || Date.now() - Date.parse(r.startedAt) > 2 * 86_400_000;
      await d.ref.update({ batchStatus: b.status, counts: b.counts, errorBreakdown: b.errorBreakdown ?? null, open: !done, polledAt: new Date().toISOString() });
      n += 1;
    } catch (err) {
      if (err instanceof TreeexError && err.status === 404) await d.ref.update({ open: false, error: "Treeex has no record of this batch" });
      else console.error("[whatsapp/pollRuns]", collegeId, d.id, err);
    }
  }
  return n;
}

/** One college's tick: each message that is due now, then the batches still running. */
export async function sweepWhatsappCollege(db: Db, collegeId: string, group: TemplateSettings, now = new Date(), budget: SendBudget = makeBudget(60_000)) {
  const date = istDateKey(now);
  const clock = { date, time: istTimeHHMM(now), weekday: istDayOfWeek(now) };
  const [s, templates] = await Promise.all([loadCollegeSettings(db, collegeId), loadEffectiveTemplates(db, collegeId, group)]);
  const ran: RunRow[] = [];
  for (const kind of MESSAGE_KINDS) {
    const t = templates[kind];
    if (!t || !dueNow(kind, s[kind], clock)) continue;
    ran.push(await runKind(db, collegeId, kind, t, s, date, budget));
  }
  const polled = await pollRuns(db, collegeId, templates, budget);
  return { ran, polled };
}
