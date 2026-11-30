import type { Firestore } from "firebase-admin/firestore";
import { loadDashDay, scopedSections } from "./hodDashboardServer";
import { datesBetween, rollUpHistory, type AdjustmentRow, type PermissionRow } from "./hodDayReport";
import { loadAttendanceDashboard } from "@/lib/studentAttendance/dashboardServer";
import type { ClassAdjustment } from "@/types/classAdjustment";
import type { PermissionRequest } from "@/types/permission";

// HOD > Day Report (GET /api/college/hod/day-report, .../history). A day = the HOD dashboard's day for that date
// (loadDashDay: class grid with flags + class work, students, leave and cover) plus that day's class adjustments and
// faculty permissions, all limited to the HOD's department tree (scopedSections - the dashboard's own scope).
// History runs the same day for every date of the range (a few at a time, each cached), so the two never disagree.

type Db = Firestore;
const STATUS_LABEL: Record<string, string> = { ACCEPTED: "Accepted", PENDING: "Waiting for colleague", DECLINED: "Declined", CANCELLED: "Cancelled", APPROVED: "Approved", REJECTED: "Rejected" };
const permissionLabel = (s: string) => (s.startsWith("PENDING") ? "Pending" : STATUS_LABEL[s] ?? s);

export interface DayAdjustment {
  kind: "ADJUST" | "SWAP"; status: string; statusLabel: string; arrangedBy: string; reason: string;
  legs: { period: number; section: string; start: string; end: string; fromName: string; fromSubject: string; toName: string; toSubject: string }[];
}
export interface DayPermission { name: string; from: string; to: string; minutes: number; reason: string; status: string; statusLabel: string }

async function scopeOf(db: Db, collegeId: string, uid: string) {
  const s = await scopedSections(db, collegeId, { kind: "hod", uid });
  return { sectionDepts: new Set(s.sections.map((x) => x.department)), facultyDepts: new Set(s.facultyDepts ?? []) };
}

async function adjustmentsBetween(db: Db, collegeId: string, from: string, to: string, sectionDepts: Set<string>): Promise<(ClassAdjustment & { id: string })[]> {
  const q = db.collection("colleges").doc(collegeId).collection("classAdjustments");
  const snap = from === to ? await q.where("date", "==", from).get() : await q.where("date", ">=", from).where("date", "<=", to).get();
  return snap.docs.map((d) => ({ ...(d.data() as ClassAdjustment), id: d.id }))
    .filter((a) => (a.departmentNames ?? []).some((n) => sectionDepts.has(n)));
}

async function permissionsBetween(db: Db, collegeId: string, from: string, to: string, facultyDepts: Set<string>): Promise<PermissionRequest[]> {
  const q = db.collection("colleges").doc(collegeId).collection("permissionRequests");
  const snap = from === to ? await q.where("date", "==", from).get() : await q.where("date", ">=", from).where("date", "<=", to).get();
  return snap.docs.map((d) => d.data() as PermissionRequest).filter((p) => !!p.department && facultyDepts.has(p.department) && p.status !== "CANCELLED");
}

/** One day for an HOD: the dashboard day + adjustments + permissions. */
export async function loadDayReport(db: Db, collegeId: string, uid: string, date: string, fresh = false) {
  const [day, scope] = await Promise.all([loadDashDay(db, collegeId, { kind: "hod", uid }, date, fresh), scopeOf(db, collegeId, uid)]);
  const [adj, perms] = await Promise.all([
    adjustmentsBetween(db, collegeId, date, date, scope.sectionDepts),
    permissionsBetween(db, collegeId, date, date, scope.facultyDepts),
  ]);
  const adjustments: DayAdjustment[] = adj
    .map((a) => ({
      kind: a.kind, status: a.status, statusLabel: STATUS_LABEL[a.status] ?? a.status,
      arrangedBy: a.createdBy === "HOD" ? `${a.createdByName} (HOD)` : a.createdByName, reason: a.reason ?? "",
      legs: (a.legs ?? []).map((l) => ({
        period: l.periodNumber, section: l.sectionName, start: l.startTime ?? "", end: l.endTime ?? "",
        fromName: l.fromFacultyName, fromSubject: l.fromSubjectName, toName: l.toFacultyName, toSubject: l.toSubjectName,
      })),
    }))
    .sort((a, b) => (a.legs[0]?.period ?? 0) - (b.legs[0]?.period ?? 0));
  const permissions: DayPermission[] = perms
    .map((p) => ({ name: p.employeeName, from: p.fromTime, to: p.toTime, minutes: p.minutes, reason: p.reason, status: p.status, statusLabel: permissionLabel(p.status) }))
    .sort((a, b) => a.from.localeCompare(b.from) || a.name.localeCompare(b.name));
  return { ...day, adjustments, permissions };
}

const historyCache = new Map<string, { at: number; value: Awaited<ReturnType<typeof computeHistory>> }>();

/** History over from..to (at most 31 days): per day, per faculty, per section. Cached 10 minutes per HOD + range. */
export async function loadDayHistory(db: Db, collegeId: string, uid: string, from: string, to: string, fresh = false) {
  const key = `${collegeId}:${uid}:${from}:${to}`;
  const hit = historyCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < 10 * 60_000 && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  const value = await computeHistory(db, collegeId, uid, from, to, fresh);
  historyCache.set(key, { at: Date.now(), value });
  if (historyCache.size > 100) historyCache.delete(historyCache.keys().next().value!);
  return value;
}

async function computeHistory(db: Db, collegeId: string, uid: string, from: string, to: string, fresh: boolean) {
  const dates = datesBetween(from, to);
  const scope = await scopeOf(db, collegeId, uid);
  // Four days at a time: each day is the dashboard's day (a few hundred small timetable reads for a department).
  const days: Awaited<ReturnType<typeof loadDashDay>>[] = [];
  for (let i = 0; i < dates.length; i += 4) {
    days.push(...await Promise.all(dates.slice(i, i + 4).map((d) => loadDashDay(db, collegeId, { kind: "hod", uid }, d, fresh))));
  }
  const [adj, perms, sectionFigures] = await Promise.all([
    adjustmentsBetween(db, collegeId, from, to, scope.sectionDepts),
    permissionsBetween(db, collegeId, from, to, scope.facultyDepts),
    loadAttendanceDashboard(db, collegeId, { kind: "hod", uid }, { range: "custom", from, to }, fresh),
  ]);
  const adjustments: AdjustmentRow[] = adj.flatMap((a) => (a.legs ?? []).map((l) => ({ date: a.date, kind: a.kind, status: a.status, fromName: l.fromFacultyName, toName: l.toFacultyName })));
  // Leave cover (a substitute taking a period of a colleague on leave) counts as given / taken too.
  for (const d of days) for (const l of d.onLeave) for (const c of l.covers) adjustments.push({ date: d.date, kind: "LEAVE", status: "APPROVED", fromName: l.name, toName: (c.held ? c.by : c.substitute) ?? "" });
  const permissions: PermissionRow[] = perms.map((p) => ({ date: p.date, name: p.employeeName, status: p.status }));
  const rolled = rollUpHistory(days, adjustments, permissions);
  return {
    from, to, ...rolled,
    sections: sectionFigures.sections.map((s) => ({ label: s.label, department: s.department, strength: s.strength, classes: s.classes, pct: s.pct, below: s.below }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  };
}
