import type { Firestore } from "firebase-admin/firestore";
import { FACULTY_GROUP_LABELS, facultyGroupOf } from "@/lib/faculty/facultyGroup";
import { monthDates, parseDayMark, type DayMark, type MonthlyLeaveCode, type SheetPerson, type UploadRow } from "@/lib/faculty/monthlyUploadSheet";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { BALANCES_COL, REQUESTS_COL, balanceDocId, commitApproval, computeFallbackEntitled, releaseApproval, splitLeaveDays } from "@/lib/leave/balanceEngine";
import { enumerateWorkingDates, isoDateKey, todayISODate } from "@/lib/leave/dayCounter";
import { getHolidayDateKeys } from "@/lib/leave/holidaysCount";
import { leavePartOn } from "@/lib/leave/leaveDayParts";
import { getOrCreateProfile } from "@/lib/leave/profile";
import { LEAVE_TYPE_SEED } from "@/lib/leave/seedData";
import { designationLabel } from "@/lib/designations/config";
import { staffGroupOf } from "@/lib/supportingStaff/staffGroup";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { EMPLOYEE_CATEGORY_LABELS, type EmployeeCategory } from "@/types/core";
import { STAFF_EMPLOYEE_CATEGORY_LABELS, type StaffEmployeeCategory } from "@/types/supportingStaff";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { dmy } from "@/lib/utils";
import type { LeaveRequest, LeaveTypeCode } from "@/types/leave";

// College Office's monthly attendance and leave for the College and Admin faculty groups (Office-Only included) and
// Admin supporting staff.
// One upload covers one month; uploading the month again replaces what the last upload wrote:
//   * attendanceRecords/{uid}_{date} carry `officeUpload: "YYYY-MM"`; a day the person had checked in keeps that record
//     unless the sheet says they were not present (the old record is kept inside, and comes back if the sheet changes);
//   * leave is recorded as already-APPROVED requests tagged `officeUpload`, committing balance and Loss of Pay; the
//     earlier upload's requests are cancelled and their balance given back first;
//   * leave approved in the app always stands - the sheet never overrides it.
// Plain faculty / staff logins only: a person who signs in with a post (HOD, Principal ...) records their own.

const LIMITED = (code: LeaveTypeCode) => {
  const lt = LEAVE_TYPE_SEED.find((t) => t.code === code);
  return lt && !lt.rules.unlimited ? lt : null;
};
const CLOSED = new Set(["RESIGNED", "RETIRED"]);
const asDate = (v: unknown): Date | null => (v as { toDate?: () => Date } | undefined)?.toDate?.() ?? (v instanceof Date ? v : null);
/** A "YYYY-MM-DD" as local midnight, the form leave and attendance dates are stored in. */
const localDate = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };

export interface UploadPerson extends SheetPerson {
  uid: string; recordId: string; category: string; designation: string;
  /** The dates of the month (up to today) this person's sheet row is read for. */
  workingDates: string[];
}

interface StaffRecord {
  employeeId?: string; mobileNo?: string; userUid?: string; status?: string; department?: string; joiningDate?: unknown;
  employeeCategory?: string; designation?: string; officeOnly?: unknown; legalName?: string; staffGroup?: string; staffCategory?: string;
}

type Roster = { people: UploadPerson[]; skipped: { name: string; reason: string }[] };

export function monthlyRoster(db: Firestore, collegeId: string, month: string, today = todayISODate()): Promise<Roster> {
  return staffRoster(db, collegeId, monthDates(month), today);
}

/** The people the office manages, with their working days among `dates` (one month or a whole year). */
export async function staffRoster(db: Firestore, collegeId: string, dates: string[], today = todayISODate()): Promise<Roster> {
  const college = db.collection("colleges").doc(collegeId);
  const [facultySnap, staffSnap] = await Promise.all([college.collection("facultyMembers").get(), college.collection("supportingStaff").get()]);
  const faculty = facultySnap.docs.filter((d) => facultyGroupOf(d.data() as StaffRecord) !== "DEPT");
  const staff = staffSnap.docs.filter((d) => staffGroupOf(d.data() as StaffRecord) === "ADMIN");
  const uids = [...new Set([...faculty, ...staff].map((d) => (d.data() as StaffRecord).userUid).filter((u): u is string => !!u))];
  const logins = uids.length ? await db.getAll(...uids.map((uid) => college.collection("users").doc(uid))) : [];
  const roleOf = new Map(logins.map((d) => [d.id, String((d.data() as { role?: string } | undefined)?.role ?? "")]));
  const [first, last] = [localDate(dates[0]), localDate(dates[dates.length - 1])];
  const holidays = new Map<string, Promise<Set<string>>>();
  const people: UploadPerson[] = [];
  const skipped: { name: string; reason: string }[] = [];

  async function add(
    recordId: string, f: StaffRecord, name: string,
    kind: Pick<UploadPerson, "staffType" | "groupLabel" | "category">, loginRole: string, key: string,
  ) {
    if (CLOSED.has(String(f.status ?? ""))) return;
    if (!f.userUid) { skipped.push({ name, reason: "No login" }); return; }
    if (!key) { skipped.push({ name, reason: "No Employee ID" }); return; }
    const role = roleOf.get(f.userUid);
    if (role && role !== loginRole) { skipped.push({ name, reason: "Holds a post and records their own attendance" }); return; }

    const department = f.department ?? "";
    if (!holidays.has(department)) holidays.set(department, getHolidayDateKeys(db, collegeId, first, last, department || undefined));
    const joined = asDate(f.joiningDate);
    const joinedKey = joined ? isoDateKey(joined) : "";
    const working = enumerateWorkingDates(first, last, await holidays.get(department)!).map(isoDateKey).filter((d) => d >= joinedKey);
    const workingSet = new Set(working);
    people.push({
      uid: f.userUid, recordId, employeeId: key, name, department, ...kind,
      designation: designationLabel(f.designation),
      offDates: dates.filter((d) => !workingSet.has(d)),
      workingDates: working.filter((d) => d <= today),
    });
  }

  for (const doc of faculty) {
    const f = doc.data() as StaffRecord;
    const group = facultyGroupOf(f);
    const category = EMPLOYEE_CATEGORY_LABELS[f.employeeCategory as EmployeeCategory] ?? "";
    await add(doc.id, f, facultyDisplayName(f as Parameters<typeof facultyDisplayName>[0]),
      { staffType: "Faculty", groupLabel: FACULTY_GROUP_LABELS[group], category }, "PANEL_MEMBER", f.employeeId?.trim() ?? "");
  }
  for (const doc of staff) {
    const s = doc.data() as StaffRecord;
    const category = STAFF_EMPLOYEE_CATEGORY_LABELS[s.employeeCategory as StaffEmployeeCategory] ?? "";
    // Employee ID is optional for supporting staff: without one the sheet lists their Mobile No.
    await add(doc.id, s, supportingStaffDisplayName(s),
      { staffType: "Supporting Staff", groupLabel: "Supporting Staff - Admin", category }, "COLLEGE_STAFF", s.employeeId?.trim() || (s.mobileNo ?? ""));
  }
  people.sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
  return { people, skipped };
}

interface LeaveRun { code: LeaveTypeCode; from: string; to: string; days: number; half: boolean }
const runKey = (r: { code?: string; from: string; to: string; days: number }) => `${r.code}|${r.from}|${r.to}|${r.days}`;

/** Consecutive working days with the same leave become one request; a half day is always its own. */
function leaveRuns(working: string[], marks: Map<string, DayMark>): LeaveRun[] {
  const runs: LeaveRun[] = [];
  let open: LeaveRun | null = null;
  for (const date of working) {
    const m = marks.get(date);
    if (!m || m.kind !== "LEAVE") { open = null; continue; }
    if (m.half) { runs.push({ code: m.code, from: date, to: date, days: 0.5, half: true }); open = null; continue; }
    if (open && open.code === m.code) { open.to = date; open.days += 1; continue; }
    open = { code: m.code, from: date, to: date, days: 1, half: false };
    runs.push(open);
  }
  return runs;
}

export interface PersonResult {
  employeeId: string; name: string; department: string;
  present: number; absent: number; halfDays: number; leave: Partial<Record<LeaveTypeCode, number>>;
  lopDays: number; notes: string[];
}
export interface UploadResult {
  applied: boolean;
  people: PersonResult[];
  failed: { row: number; employeeId: string; error: string }[];
  notInFile: { employeeId: string; name: string }[];
}

type StoredRequest = LeaveRequest & { officeUpload?: string };

export async function runMonthlyUpload(input: {
  db: Firestore; collegeId: string; month: string; rows: UploadRow[]; apply: boolean;
  actor: { uid: string; name: string }; today?: string;
  /** Marking on screen: only the dates given in each row change; the month's other office entries stay as they are. */
  onlyMarked?: boolean;
}): Promise<UploadResult> {
  const { db, collegeId, month, rows, apply, actor } = input;
  const today = input.today ?? todayISODate();
  const year = Number(month.slice(0, 4));
  const { people } = await monthlyRoster(db, collegeId, month, today);
  const byId = new Map(people.map((p) => [p.employeeId.toLowerCase(), p]));
  const records = db.collection("colleges").doc(collegeId).collection("attendanceRecords");
  const result: UploadResult = { applied: apply, people: [], failed: [], notInFile: [] };
  const seen = new Set<string>();

  for (const row of rows) {
    const id = row.employeeId.toLowerCase();
    const person = byId.get(id);
    const fail = (error: string) => result.failed.push({ row: row.row, employeeId: row.employeeId, error });
    if (!person) { fail("Not in Faculty - College, Faculty - Admin or Supporting Staff - Admin, or has no login."); continue; }
    if (seen.has(id)) { fail("This Employee ID appears more than once in the file."); continue; }
    seen.add(id);

    const working = new Set(person.workingDates);
    const marks = new Map<string, DayMark>();
    const errors: string[] = [];
    const notes: string[] = [];
    for (const [date, raw] of Object.entries(row.days)) {
      const mark = parseDayMark(raw);
      if (!working.has(date)) {
        if (raw && mark !== "OFF" && raw.toUpperCase() !== "P") notes.push(`${dmy(date)}: "${raw}" ignored (${date > today ? "a future date" : "not a working day"}).`);
        continue;
      }
      if (mark === null) errors.push(`${dmy(date)}: "${raw}" is not a code.`);
      else if (mark === "OFF") errors.push(`${dmy(date)} is a working day, not a holiday.`);
      else marks.set(date, mark);
    }
    if (errors.length) { fail(errors.slice(0, 5).join(" ")); continue; }
    if (!input.onlyMarked) for (const date of person.workingDates) if (!marks.has(date)) marks.set(date, { kind: "PRESENT" });

    const requestSnap = await REQUESTS_COL(collegeId, db).where("uid", "==", person.uid).get();
    const requests = requestSnap.docs.map((d) => ({ ref: d.ref, data: d.data() as StoredRequest }));
    const previous = requests.filter((r) => r.data.officeUpload === month && r.data.status === "APPROVED");
    if (input.onlyMarked) {
      const changed = new Set(Object.keys(row.days));
      const off = [...changed].find((d) => !working.has(d));
      if (off) { fail(`${dmy(off)} is not a working day for this person.`); continue; }
      const others = person.workingDates.filter((d) => !changed.has(d));
      const kept = others.length ? await db.getAll(...others.map((d) => records.doc(`${person.uid}_${d}`))) : [];
      for (const snap of kept) {
        const data = snap.data() as { officeUpload?: string; status?: string; dateKey?: string } | undefined;
        if (!data?.officeUpload || !data.dateKey) continue;
        if (data.status === "ABSENT" || data.status === "HALF_DAY" || data.status === "PRESENT") marks.set(data.dateKey, { kind: data.status });
      }
      for (const r of previous) {
        const from = isoDateKey(asDate(r.data.fromDate)!), to = isoDateKey(asDate(r.data.toDate)!);
        for (const date of person.workingDates) {
          if (!changed.has(date) && date >= from && date <= to) marks.set(date, { kind: "LEAVE", code: r.data.leaveTypeCode as MonthlyLeaveCode, half: !!r.data.isHalfDay });
        }
      }
    }
    const inApp = requests.filter((r) => !r.data.officeUpload && r.data.status === "APPROVED" && r.data.reason !== "Imported record");
    for (const date of person.workingDates) {
      if (!inApp.some((r) => leavePartOn(r.data, date))) continue;
      if (marks.has(date) && marks.get(date)!.kind !== "PRESENT") notes.push(`${dmy(date)}: leave already approved in the app; the sheet's entry was not recorded.`);
      marks.delete(date);
    }

    const runs = leaveRuns(person.workingDates, marks);
    // Leave totals already imported for this month (College Office > Leave History) would be counted a second time.
    const imported = requests.filter((r) => r.data.reason === "Imported record" && r.data.status === "APPROVED"
      && !!asDate(r.data.fromDate) && isoDateKey(asDate(r.data.fromDate)!).startsWith(month));
    const twice = [...new Set(runs.filter((run) => imported.some((r) => r.data.leaveTypeCode === run.code)).map((run) => run.code))];
    if (twice.length) { fail(`${twice.join(", ")} for this month was already imported in Leave History. Leave those days blank, or remove the imported figure first.`); continue; }
    // Only the requests that differ are replaced: an unchanged spell of leave is not touched.
    const oldKey = (r: (typeof previous)[number]) => runKey({ code: r.data.leaveTypeCode, from: isoDateKey(asDate(r.data.fromDate)!), to: isoDateKey(asDate(r.data.toDate)!), days: r.data.totalDays });
    const newKeys = new Set(runs.map(runKey));
    const oldKeys = new Set(previous.map(oldKey));
    const stale = previous.filter((r) => !newKeys.has(oldKey(r)));
    const added = runs.filter((r) => !oldKeys.has(runKey(r)));
    const leaveUnchanged = !stale.length && !added.length;

    const totals: Partial<Record<LeaveTypeCode, number>> = {};
    for (const r of runs) totals[r.code] = (totals[r.code] ?? 0) + r.days;
    let lopDays = previous.filter((r) => newKeys.has(oldKey(r))).reduce((n, r) => n + (r.data.lopDays ?? 0), 0);
    if (!apply && !leaveUnchanged) {
      const fresh: Partial<Record<LeaveTypeCode, number>> = {};
      for (const r of added) fresh[r.code] = (fresh[r.code] ?? 0) + r.days;
      for (const [code, days] of Object.entries(fresh) as [LeaveTypeCode, number][]) {
        const lt = LIMITED(code);
        if (!lt) continue;
        const bal = (await BALANCES_COL(collegeId, db).doc(balanceDocId(person.uid, code, year)).get()).data() as { entitled?: number; used?: number } | undefined;
        const givenBack = stale.filter((r) => r.data.leaveTypeCode === code).reduce((n, r) => n + r.data.totalDays - (r.data.lopDays ?? 0), 0);
        const entitled = bal?.entitled ?? (await computeFallbackEntitled(db, collegeId, person.uid, lt));
        lopDays += Math.max(0, days - Math.max(0, entitled - (bal?.used ?? 0) + givenBack));
      }
    }

    if (apply && !leaveUnchanged) {
      const profile = added.length ? await getOrCreateProfile(db, collegeId, person.uid) : null;
      if (added.length && !profile) { fail("Unable to open this person's leave balances."); continue; }
      for (const r of stale) {
        const within = r.data.totalDays - (r.data.lopDays ?? 0);
        if (r.data.leaveTypeCode && LIMITED(r.data.leaveTypeCode) && within > 0) await releaseApproval(db, collegeId, person.uid, r.data.leaveTypeCode, year, within);
        await r.ref.update({ status: "CANCELLED", updatedAt: new Date(), replacedByUploadBy: actor.uid });
      }
      for (const run of added) {
        const now = new Date();
        const lt = LIMITED(run.code);
        let lop = 0;
        if (lt) {
          const split = await splitLeaveDays(db, collegeId, person.uid, lt, year, run.days);
          lop = split.lopDays;
          if (split.withinBalance > 0) await commitApproval(db, collegeId, person.uid, run.code, year, split.withinBalance);
        }
        lopDays += lop;
        await REQUESTS_COL(collegeId, db).add({
          collegeId, uid: person.uid, employeeName: person.name,
          ...(person.department ? { department: person.department } : {}),
          leaveTypeCode: run.code, isOtherRequest: false,
          fromDate: localDate(run.from), toDate: localDate(run.to), totalDays: run.days,
          ...(run.half ? { isHalfDay: true, halfDaySession: "FN" } : {}),
          reason: "Recorded by the College Office", officeUpload: month,
          status: "APPROVED", lopDays: lop,
          hodAction: { action: "APPROVED", by: actor.uid, byName: actor.name, at: now, remarks: "Monthly upload" },
          createdAt: now, updatedAt: now,
        });
      }
    }

    if (apply) {
      const refs = person.workingDates.map((d) => records.doc(`${person.uid}_${d}`));
      const snaps = refs.length ? await db.getAll(...refs) : [];
      const batch = new ChunkedBatch(db);
      person.workingDates.forEach((date, i) => {
        const existing = snaps[i].exists ? (snaps[i].data() as Record<string, unknown>) : null;
        // What was there before any upload touched this day.
        const own = existing?.officeUpload ? ((existing.replaced as Record<string, unknown> | undefined) ?? null) : existing;
        const mark = marks.get(date);
        // Leave approved in the app, or a day they were present and had checked in: their own record stands.
        if (!mark || (mark.kind === "PRESENT" && own)) {
          if (existing?.officeUpload && own) batch.set(refs[i], own);
          else if (existing?.officeUpload) batch.delete(refs[i]);
          return;
        }
        const status = mark.kind === "ABSENT" ? "ABSENT" : mark.kind === "HALF_DAY" ? "HALF_DAY" : mark.kind === "LEAVE" && !mark.half ? "ON_LEAVE" : "PRESENT";
        batch.set(refs[i], {
          collegeId, facultyId: person.uid, facultyName: person.name, department: person.department,
          date: localDate(date), dateKey: date, status, source: "IMPORTED", markedBy: actor.uid,
          officeUpload: month, ...(mark.kind === "LEAVE" ? { remarks: mark.half ? `Half day ${mark.code}` : mark.code } : {}),
          ...(own ? { replaced: own } : {}), createdAt: new Date(), updatedAt: new Date(),
        });
      });
      await batch.commit();
    }

    const values = [...marks.values()];
    result.people.push({
      employeeId: person.employeeId, name: person.name, department: person.department,
      present: values.filter((m) => m.kind === "PRESENT").length,
      absent: values.filter((m) => m.kind === "ABSENT").length,
      halfDays: values.filter((m) => m.kind === "HALF_DAY").length,
      leave: totals, lopDays, notes,
    });
  }

  result.notInFile = input.onlyMarked ? [] : people.filter((p) => !seen.has(p.employeeId.toLowerCase())).map((p) => ({ employeeId: p.employeeId, name: p.name }));
  return result;
}

/** What one date already holds for a person. */
export interface DayCell {
  /** "" = nothing recorded yet. */
  code: string;
  /** Why this person can't be marked on this date (holiday, leave approved in the app). */
  locked?: string;
  note?: string;
}

interface PersonInfo {
  employeeId: string; name: string; department: string; groupLabel: string;
  staffType: string; category: string; designation: string;
}
export type DayRow = PersonInfo & DayCell;
export type RangeRow = PersonInfo & { days: Record<string, DayCell> };

/** Each person on the list with what every date already holds, to pre-fill the tick list and the grid. */
export async function rangeView(db: Firestore, collegeId: string, dates: string[], today = todayISODate()): Promise<RangeRow[]> {
  const { people } = await staffRoster(db, collegeId, dates, today);
  const records = db.collection("colleges").doc(collegeId).collection("attendanceRecords");
  return Promise.all(people.map(async (p) => {
    const info = { employeeId: p.employeeId, name: p.name, department: p.department, groupLabel: p.groupLabel, staffType: p.staffType, category: p.category, designation: p.designation };
    const working = new Set(p.workingDates);
    const [requestSnap, snaps] = await Promise.all([
      REQUESTS_COL(collegeId, db).where("uid", "==", p.uid).get(),
      working.size ? db.getAll(...p.workingDates.map((d) => records.doc(`${p.uid}_${d}`))) : [],
    ]);
    const approved = requestSnap.docs.map((d) => d.data() as StoredRequest).filter((r) => r.status === "APPROVED" && r.reason !== "Imported record");
    const recordOf = new Map(p.workingDates.map((d, i) => [d, snaps[i].data() as { officeUpload?: string; status?: string; checkIn?: string } | undefined]));
    const cell = (date: string): DayCell => {
      if (!working.has(date)) return { code: "", locked: "Not a working day" };
      const requests = approved.filter((r) => leavePartOn(r, date));
      const inApp = requests.find((r) => !r.officeUpload);
      if (inApp) return { code: "", locked: `Leave approved in the app (${inApp.leaveTypeCode ?? "Other"})` };
      const rec = recordOf.get(date);
      const leave = requests.find((r) => r.officeUpload);
      const code = leave ? `${leave.leaveTypeCode}${leave.isHalfDay ? "/2" : ""}`
        : rec?.status === "ABSENT" ? "A" : rec?.status === "HALF_DAY" ? "HD" : rec?.status === "PRESENT" ? "P" : "";
      return { code, ...(rec?.checkIn && !rec.officeUpload ? { note: `Checked in at ${rec.checkIn}` } : {}) };
    };
    return { ...info, days: Object.fromEntries(dates.map((d) => [d, cell(d)])) };
  }));
}

export async function dayView(db: Firestore, collegeId: string, date: string, today = todayISODate()): Promise<DayRow[]> {
  return (await rangeView(db, collegeId, [date], today)).map(({ days, ...p }) => ({ ...p, ...days[date] }));
}
