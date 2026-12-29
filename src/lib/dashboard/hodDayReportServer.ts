import type { Firestore } from "firebase-admin/firestore";
import { loadDashDay, scopedSections, type DashScope } from "./hodDashboardServer";
import { datesBetween, dayForDepartment, rollUpHistory, type AdjustmentRow, type PermissionRow } from "./hodDayReport";
import { loadAttendanceDashboard } from "@/lib/studentAttendance/dashboardServer";
import type { ClassAdjustment } from "@/types/classAdjustment";
import { legDateOf } from "@/lib/classAdjustments/rules";
import type { PermissionRequest } from "@/types/permission";

// HOD > Day Report (GET /api/college/hod/day-report, .../history). A day = the HOD dashboard's day for that date
// (loadDashDay: class grid with flags + class work, students, leave and cover) plus that day's class adjustments and
// faculty permissions, all limited to the HOD's department tree (scopedSections - the dashboard's own scope); for the
// Principal / VP / College Admin (`{ kind: "college" }`) the whole college, optionally narrowed to one department
// (dayForDepartment - its sections, its faculty).
// History runs the same day for every date of the range (a few at a time, each cached), so the two never disagree.

type Db = Firestore;
const STATUS_LABEL: Record<string, string> = { ACCEPTED: "Accepted", PENDING: "Waiting for colleague", DECLINED: "Declined", CANCELLED: "Cancelled", APPROVED: "Approved", REJECTED: "Rejected" };
const permissionLabel = (s: string) => (s.startsWith("PENDING") ? "Pending" : STATUS_LABEL[s] ?? s);

export interface DayAdjustment {
  kind: "ADJUST" | "SWAP"; status: string; statusLabel: string; arrangedBy: string; reason: string;
  /** Departments of the sections it touches (the Department picker of the whole-college report). */
  departments: string[];
  legs: { period: number; section: string; start: string; end: string; fromName: string; fromSubject: string; toName: string; toSubject: string }[];
}
export interface DayPermission { name: string; department: string; from: string; to: string; minutes: number; reason: string; status: string; statusLabel: string }

/** Which adjustments / permissions belong to the report: the HOD's departments, or (null) the whole college. */
async function scopeOf(db: Db, collegeId: string, who: DashScope): Promise<{ sectionDepts: Set<string> | null; facultyDepts: Set<string> | null; sectionIds: Set<string> | null }> {
  if (who.kind === "college") return { sectionDepts: null, facultyDepts: null, sectionIds: null };
  const s = await scopedSections(db, collegeId, who);
  // With a year picked, an adjustment belongs only if one of its periods is in that year's sections.
  return { sectionDepts: new Set(s.sections.map((x) => x.department)), facultyDepts: new Set(s.facultyDepts ?? []), sectionIds: who.year ? new Set(s.sections.map((x) => x.id)) : null };
}

const inSections = (a: ClassAdjustment, ids: Set<string> | null) => !ids || (a.legs ?? []).some((l) => ids.has(l.sectionId));

export async function adjustmentsBetween(db: Db, collegeId: string, from: string, to: string, sectionDepts: Set<string> | null): Promise<(ClassAdjustment & { id: string })[]> {
  const q = db.collection("colleges").doc(collegeId).collection("classAdjustments");
  // A swap on two different days is stored under its earlier day in `date` and its later one in `swapDate`: both are read,
  // and only the legs that fall inside [from, to] are kept (each leg belongs to its own day).
  const [byDate, bySwapDate] = await Promise.all(["date", "swapDate"].map((field) =>
    from === to ? q.where(field, "==", from).get() : q.where(field, ">=", from).where(field, "<=", to).get()));
  const seen = new Set<string>();
  const out: (ClassAdjustment & { id: string })[] = [];
  for (const d of [...byDate.docs, ...bySwapDate.docs]) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const a = { ...(d.data() as ClassAdjustment), id: d.id };
    const legs = (a.legs ?? []).filter((l) => { const day = legDateOf(a, l); return day >= from && day <= to; });
    if (!legs.length) continue;
    if (sectionDepts && !(a.departmentNames ?? []).some((n) => sectionDepts.has(n))) continue;
    out.push({ ...a, legs });
  }
  return out;
}

async function permissionsBetween(db: Db, collegeId: string, from: string, to: string, facultyDepts: Set<string> | null): Promise<PermissionRequest[]> {
  const q = db.collection("colleges").doc(collegeId).collection("permissionRequests");
  const snap = from === to ? await q.where("date", "==", from).get() : await q.where("date", ">=", from).where("date", "<=", to).get();
  return snap.docs.map((d) => d.data() as PermissionRequest).filter((p) => (!facultyDepts || (!!p.department && facultyDepts.has(p.department))) && p.status !== "CANCELLED");
}

/** One day: the dashboard day + adjustments + permissions - an HOD's departments, or the whole college (optionally one
 *  department of it). */
export async function loadDayReport(db: Db, collegeId: string, who: DashScope, date: string, fresh = false, department = "") {
  const [day, scope] = await Promise.all([loadDashDay(db, collegeId, who, date, fresh), scopeOf(db, collegeId, who)]);
  const [adj, perms] = await Promise.all([
    adjustmentsBetween(db, collegeId, date, date, scope.sectionDepts),
    permissionsBetween(db, collegeId, date, date, scope.facultyDepts),
  ]);
  const adjustments: DayAdjustment[] = adj
    .filter((a) => inSections(a, scope.sectionIds))
    .map((a) => ({
      kind: a.kind, status: a.status, statusLabel: STATUS_LABEL[a.status] ?? a.status,
      arrangedBy: a.createdBy === "HOD" ? `${a.createdByName} (HOD)` : a.createdByName, reason: a.reason ?? "",
      departments: a.departmentNames ?? [],
      legs: (a.legs ?? []).map((l) => ({
        period: l.periodNumber, section: l.sectionName, start: l.startTime ?? "", end: l.endTime ?? "",
        fromName: l.fromFacultyName, fromSubject: l.fromSubjectName, toName: l.toFacultyName, toSubject: l.toSubjectName,
      })),
    }))
    .sort((a, b) => (a.legs[0]?.period ?? 0) - (b.legs[0]?.period ?? 0));
  const permissions: DayPermission[] = perms
    .map((p) => ({ name: p.employeeName, department: p.department ?? "", from: p.fromTime, to: p.toTime, minutes: p.minutes, reason: p.reason, status: p.status, statusLabel: permissionLabel(p.status) }))
    .sort((a, b) => a.from.localeCompare(b.from) || a.name.localeCompare(b.name));
  return dayForDepartment({ ...day, adjustments, permissions }, department);
}

const historyCache = new Map<string, { at: number; value: Awaited<ReturnType<typeof computeHistory>> }>();

/** History over from..to (at most 31 days): per day, per faculty, per section. Cached 10 minutes per viewer + range
 *  (+ department for the whole-college report). */
export async function loadDayHistory(db: Db, collegeId: string, who: DashScope, from: string, to: string, fresh = false, department = "") {
  const key = `${collegeId}:${who.kind === "hod" ? `${who.uid}:${who.year ?? ""}` : "college"}:${department}:${from}:${to}`;
  const hit = historyCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < 10 * 60_000 && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  const value = await computeHistory(db, collegeId, who, from, to, fresh, department);
  historyCache.set(key, { at: Date.now(), value });
  if (historyCache.size > 100) historyCache.delete(historyCache.keys().next().value!);
  return value;
}

async function computeHistory(db: Db, collegeId: string, who: DashScope, from: string, to: string, fresh: boolean, department: string) {
  const dates = datesBetween(from, to);
  const scope = await scopeOf(db, collegeId, who);
  // Four days at a time: each day is the dashboard's day (a few hundred small timetable reads for a department).
  const days: Awaited<ReturnType<typeof loadDashDay>>[] = [];
  for (let i = 0; i < dates.length; i += 4) {
    days.push(...await Promise.all(dates.slice(i, i + 4).map(async (d) => {
      const day = await loadDashDay(db, collegeId, who, d, fresh);
      return dayForDepartment({ ...day, students: { ...day.students, onDuty: day.students.onDuty ?? [] } }, department);
    })));
  }
  const [adj, perms, sectionFigures] = await Promise.all([
    adjustmentsBetween(db, collegeId, from, to, scope.sectionDepts),
    permissionsBetween(db, collegeId, from, to, scope.facultyDepts),
    loadAttendanceDashboard(db, collegeId, who, { range: "custom", from, to }, fresh),
  ]);
  const inDept = (names: string[] | undefined) => !department || (names ?? []).includes(department);
  const adjustments: AdjustmentRow[] = adj.filter((a) => inDept(a.departmentNames) && inSections(a, scope.sectionIds)).flatMap((a) => (a.legs ?? []).map((l) => ({ date: legDateOf(a, l), kind: a.kind, status: a.status, fromName: l.fromFacultyName, toName: l.toFacultyName })));
  // Leave cover (a substitute taking a period of a colleague on leave) counts as given / taken too.
  for (const d of days) for (const l of d.onLeave) for (const c of l.covers) adjustments.push({ date: d.date, kind: "LEAVE", status: "APPROVED", fromName: l.name, toName: (c.held ? c.by : c.substitute) ?? "" });
  const permissions: PermissionRow[] = perms.filter((p) => !department || p.department === department).map((p) => ({ date: p.date, name: p.employeeName, status: p.status }));
  const rolled = rollUpHistory(days, adjustments, permissions);
  return {
    from, to, ...rolled,
    sections: sectionFigures.sections.filter((s) => !department || s.department === department).map((s) => ({ label: s.label, department: s.department, strength: s.strength, classes: s.classes, pct: s.pct, below: s.below }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  };
}
