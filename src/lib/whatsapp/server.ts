import type { Firestore } from "firebase-admin/firestore";
import { istDateKey, istDayOfWeek, istTimeHHMM } from "@/lib/attendance/istTime";
import { scopedSections } from "@/lib/dashboard/hodDashboardServer";
import { loadEffectiveTiming, matchesCurrentSemester, resolveCurrentSemester, SEMESTERS_ENDED } from "@/lib/college/semester";
import { loadAcademicYearConfig, sessionInAcademicYear, windowForAcademicYear } from "@/lib/studentAttendance/academicYearWindow";
import { fetchSectionStudents } from "@/lib/students/sectionRoster";
import { effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import { indexDashSessions, studentFigures, addDays, type DashSession } from "@/lib/studentAttendance/dashboard";
import { toDate } from "@/lib/utils";
import { getBatch, sendBatch, TreeexError, type BatchRecipient } from "./treeex";
import {
  absentToday, buildVariables, cleanTemplates, dmyOf, dueNow, KIND_LABEL, MESSAGE_KINDS, readCollegeSettings, recipientNumbers,
  type AbsentSession, type CollegeWhatsappSettings, type ContactFields, type MessageKind, type TemplateSetting, type TemplateSettings,
} from "./rules";
import type { StudentAttendanceSession, StudentRecord } from "@/types";

// Automatic WhatsApp messages to parents (lib/whatsapp/rules.ts for the rules, treeex.ts for the API).
// Every 15 minutes the cron (api/cron/whatsapp) runs each college's messages that are due: ONE Treeex batch per
// college per message per day, its Idempotency-Key fixed by the day (WA-{college}-{kind}-{date}) and saved on the
// run BEFORE the call - a crashed or repeated tick replays it instead of sending twice. Later ticks read the batch's
// progress (Treeex has no webhooks) until it completes; the College Admin may retry its failed recipients.

type Db = Firestore;
export const templatesRef = (db: Db) => db.collection("systemSettings").doc("whatsapp");
export const collegeSettingsRef = (db: Db, c: string) => db.collection("colleges").doc(c).collection("settings").doc("whatsappMessages");
export const runsCol = (db: Db, c: string) => db.collection("colleges").doc(c).collection("whatsappRuns");

export async function loadTemplates(db: Db): Promise<TemplateSettings> {
  const r = cleanTemplates((await templatesRef(db).get()).data()?.templates);
  return r.ok ? r.value : {};
}
export async function loadCollegeSettings(db: Db, collegeId: string): Promise<CollegeWhatsappSettings> {
  return readCollegeSettings((await collegeSettingsRef(db, collegeId).get()).data());
}

export interface Planned { studentId: string; name: string; rollNumber: string; to: string; variables: string[] }
export interface RunRow {
  id: string; kind: MessageKind; date: string; status: "SENDING" | "SENT" | "FAILED" | "NOTHING_TO_SEND";
  recipients: number; students: number; noNumber: number; batchId?: string; batchStatus?: string; counts?: Record<string, number>;
  error?: string; startedAt: string; open?: boolean; retriedAt?: string; retriedByName?: string;
}

const chunk = <T,>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const SKIP_STATUS = new Set(["DISCONTINUED", "DETAINED", "GRADUATED"]);
const classLabel = (s: Pick<StudentRecord, "department" | "section">) => [s.department, s.section].filter(Boolean).join(" - ");

async function collegeName(db: Db, collegeId: string) {
  return String((await db.collection("colleges").doc(collegeId).get()).data()?.name ?? "");
}

/** Absent today: every student absent for at least N periods of today's posted (SUBMITTED) classes. */
async function planAbsent(db: Db, collegeId: string, t: TemplateSetting, s: CollegeWhatsappSettings, date: string) {
  const college = db.collection("colleges").doc(collegeId);
  const snap = await college.collection("studentAttendance").where("date", "==", date).where("status", "==", "SUBMITTED")
    .select("periodNumber", "subjectName", "entries").get();
  const sessions: AbsentSession[] = snap.docs.map((d) => {
    const r = d.data() as Pick<StudentAttendanceSession, "periodNumber" | "subjectName" | "entries">;
    return { periodNumber: r.periodNumber, subjectName: r.subjectName, entries: (r.entries ?? []).map((e) => ({ studentId: e.studentId, status: e.status ?? null })) };
  });
  const absent = absentToday(sessions, s.ABSENT_TODAY.minAbsentPeriods ?? 1);
  const name = await collegeName(db, collegeId);
  const planned: Planned[] = [];
  let noNumber = 0, students = 0;
  for (const ids of chunk([...absent.keys()], 300)) {
    const docs = await db.getAll(...ids.map((id) => college.collection("students").doc(id)));
    for (const d of docs) {
      if (!d.exists) continue;
      const stu = d.data() as StudentRecord & ContactFields;
      if (SKIP_STATUS.has(String(stu.status))) continue;
      const a = absent.get(d.id)!;
      students += 1;
      const to = recipientNumbers(stu, s.recipients);
      if (!to.length) { noNumber += 1; continue; }
      const variables = buildVariables(t.variables, {
        studentName: stu.name, regdNo: stu.rollNumber, date: dmyOf(date), absentPeriods: `${a.absent} of ${a.held}`,
        absentSubjects: a.subjects.join(", "), section: classLabel(stu), collegeName: name,
      });
      for (const n of to) planned.push({ studentId: d.id, name: stu.name, rollNumber: stu.rollNumber, to: n, variables });
    }
  }
  return { planned, students, noNumber };
}

/** Low attendance: each section's current semester so far, the same counting as the reports (roster, DOJ, on duty). */
async function planLow(db: Db, collegeId: string, t: TemplateSetting, s: CollegeWhatsappSettings, today: string) {
  const college = db.collection("colleges").doc(collegeId);
  const threshold = s.LOW_ATTENDANCE.threshold ?? 75;
  const { sections } = await scopedSections(db, collegeId, { kind: "college" });
  const cfg = await loadAcademicYearConfig(db, collegeId);
  const window = windowForAcademicYear(cfg.currentLabel, cfg);
  const name = await collegeName(db, collegeId);
  const planned: Planned[] = [];
  let noNumber = 0, students = 0;
  for (const group of chunk(sections, 10)) {
    await Promise.all(group.map(async (sec) => {
      const timing = await loadEffectiveTiming(db, collegeId, sec.courseId, sec.year).catch(() => null);
      const current = resolveCurrentSemester(timing, new Date());
      // Every semester of this course-year has ended and no next one is set (the reset state): there is no current
      // semester to measure, so nobody is messaged - never the whole academic year's numbers.
      if (current === SEMESTERS_ENDED) return;
      const startRaw = timing?.semesters?.find((x) => x.semester === current)?.startDate;
      const start = startRaw ? toDate(startRaw) : null;
      const from = start ? istDateKey(start) : window?.from ?? addDays(today, -120);
      const [snap, roster] = await Promise.all([
        college.collection("studentAttendance").where("sectionId", "==", sec.id).where("status", "==", "SUBMITTED")
          .where("date", ">=", from).where("date", "<=", today)
          .select("date", "periodNumber", "subjectId", "subjectName", "entries", "semester", "academicYear").get(),
        fetchSectionStudents(college, { department: sec.department, sectionName: sec.name, year: sec.year, courseId: sec.courseId }),
      ]);
      const list: DashSession[] = snap.docs.map((d) => d.data() as StudentAttendanceSession)
        .filter((r) => (current == null || matchesCurrentSemester(r.semester, current)) && sessionInAcademicYear(r, window ?? null))
        .map((r) => ({ sectionId: sec.id, date: r.date, periodNumber: r.periodNumber, subjectId: r.subjectId, subjectName: r.subjectName, entries: (r.entries ?? []).map((e) => ({ studentId: e.studentId, status: e.status ?? null })) }));
      if (!list.length) return;
      const indexed = indexDashSessions(list);
      for (const stu of roster) {
        if (SKIP_STATUS.has(String(stu.status))) continue;
        const f = studentFigures(indexed, stu.id, from, today, effectiveJoiningDate(stu));
        if (f.pct == null || f.pct >= threshold) continue;
        students += 1;
        const to = recipientNumbers(stu as ContactFields, s.recipients);
        if (!to.length) { noNumber += 1; continue; }
        const variables = buildVariables(t.variables, {
          studentName: stu.name, regdNo: stu.rollNumber, percentage: `${f.pct}%`, asOf: dmyOf(today), classesHeld: f.held,
          classesAttended: f.attended, threshold: `${threshold}%`, section: sec.label, collegeName: name,
        });
        for (const n of to) planned.push({ studentId: stu.id, name: stu.name, rollNumber: stu.rollNumber, to: n, variables });
      }
    }));
  }
  return { planned, students, noNumber };
}

export function planFor(db: Db, collegeId: string, kind: MessageKind, t: TemplateSetting, s: CollegeWhatsappSettings, date: string) {
  return kind === "ABSENT_TODAY" ? planAbsent(db, collegeId, t, s, date) : planLow(db, collegeId, t, s, date);
}

const idempotencyKey = (collegeId: string, kind: MessageKind, date: string) => `WA-${collegeId}-${kind}-${date}`;

/** Sends one message kind for one college today (once). Returns what happened. */
export async function runKind(db: Db, collegeId: string, kind: MessageKind, t: TemplateSetting, s: CollegeWhatsappSettings, date: string): Promise<RunRow> {
  const runRef = runsCol(db, collegeId).doc(`${kind}__${date}`);
  const settingsRef = collegeSettingsRef(db, collegeId);
  const existing = (await runRef.get()).data() as RunRow | undefined;
  if (existing && existing.status !== "SENDING") {
    await settingsRef.set({ [kind]: { lastRunDate: date } }, { merge: true });
    return existing;
  }
  const { planned, students, noNumber } = await planFor(db, collegeId, kind, t, s, date);
  const base = { id: runRef.id, kind, date, recipients: planned.length, students, noNumber, startedAt: existing?.startedAt ?? new Date().toISOString(), template: t.template };
  if (!planned.length) {
    const row: RunRow = { ...base, status: "NOTHING_TO_SEND" };
    await runRef.set(row);
    await settingsRef.set({ [kind]: { lastRunDate: date } }, { merge: true });
    return row;
  }
  const key = idempotencyKey(collegeId, kind, date);
  // Saved before the call: a crash after Treeex accepted it is replayed with the same key on the next tick.
  await runRef.set({ ...base, status: "SENDING", idempotencyKey: key, sample: planned.slice(0, 200).map((p) => ({ studentId: p.studentId, rollNumber: p.rollNumber, to: p.to.replace(/\d(?=\d{4})/g, "X") })) });
  let row: RunRow;
  try {
    const recipients: BatchRecipient[] = planned.map((p) => ({ to: p.to, name: p.name, variables: p.variables }));
    const res = await sendBatch({ name: `${KIND_LABEL[kind]} ${date}`, template: t.template, languageCode: t.languageCode, recipients, idempotencyKey: key });
    row = { ...base, status: "SENT", batchId: res.batchId, batchStatus: res.status || "running", open: true };
  } catch (err) {
    if (!(err instanceof TreeexError)) throw err; // network / timeout: outcome unknown - stays SENDING, the next tick replays the key
    row = { ...base, status: "FAILED", error: `${err.code}: ${err.message}` };
  }
  await runRef.set(row, { merge: true });
  await settingsRef.set({ [kind]: { lastRunDate: date } }, { merge: true });
  return row;
}

/** Reads the progress of this college's batches still running (up to 2 days old). */
export async function pollRuns(db: Db, collegeId: string): Promise<number> {
  const snap = await runsCol(db, collegeId).where("open", "==", true).limit(20).get();
  let n = 0;
  for (const d of snap.docs) {
    const r = d.data() as RunRow;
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
export async function sweepWhatsappCollege(db: Db, collegeId: string, templates: TemplateSettings, now = new Date()) {
  const date = istDateKey(now);
  const clock = { date, time: istTimeHHMM(now), weekday: istDayOfWeek(now) };
  const s = await loadCollegeSettings(db, collegeId);
  const ran: RunRow[] = [];
  for (const kind of MESSAGE_KINDS) {
    const t = templates[kind];
    if (!t || !dueNow(kind, s[kind], clock)) continue;
    ran.push(await runKind(db, collegeId, kind, t, s, date));
  }
  const polled = await pollRuns(db, collegeId);
  return { ran, polled };
}
