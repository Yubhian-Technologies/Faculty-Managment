import type { Firestore } from "firebase-admin/firestore";
import { Timestamp } from "firebase-admin/firestore";
import { istDateKey, istDayOfWeek, istMidnightUTC, istTimeHHMM } from "@/lib/attendance/istTime";
import { postHolder } from "@/lib/leave/postRouting";
import { studentClassChangeAlerts } from "@/lib/alerts/studentClassChangeServer";
import type { ClassAdjustment } from "@/types";
import { getSubstitutionEntries } from "@/lib/leave/periodCoverage";
import { emitWorkflowNotification } from "@/lib/notifications/workflowNotifications";
import { getDepartmentHeadUids } from "@/lib/notify";
import { findUsersByRoles } from "@/lib/roles/findUsersByRoles";
import { UNDECIDED_LEAVE_STATUSES } from "@/lib/leave/substitutionInForce";
import { collegeEndTime } from "@/lib/attendance/attendanceTimingsServer";
import { personEndTime } from "@/lib/functionalUnits/attendanceSettings";
import { dmy } from "@/lib/utils";
import {
  ACTIVE_FROM, ACTIVE_UNTIL, CHECK_OUT_AFTER_MINUTES, CHECK_OUT_WINDOW_MINUTES, LEAVE_REMINDER_FROM, LEAVE_REMINDER_UNTIL,
  adjustmentAlerts, approverTierOf, checkOutDue, checkOutReminder, inWindow, leaveReminderFor, substituteAlerts, toMinutes,
  type AdjustmentLike, type TimedAlert,
} from "@/lib/alerts/timedAlerts";

// The timed alerts of one college for one run of the 15-minute job (rules: lib/alerts/timedAlerts.ts). Reads, per run:
// today's class adjustments (one query on `date`), the shared substitution pool (lib/leave/periodCoverage.ts - shared by
// every server instance, so usually no read), the logins of the people told; at about 4 PM once the leaves starting
// tomorrow (one range query on fromDate); after the End Time once today's attendance records. Turned off by
// TIMED_ALERTS=off.

export interface TimedAlertsResult {
  sent: number;
  considered: number;
  /** Preview only (dryRun): what would be sent, to whom - nothing is written. */
  preview?: { toUid: string; type: string; title: string; message: string; link: string }[];
}

const college = (db: Firestore, c: string) => db.collection("colleges").doc(c);

/** facultyMembers id -> login uid (only active logins). */
async function uidsOfFaculty(db: Firestore, collegeId: string, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const out = new Map<string, string>();
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const snaps = await db.getAll(...chunk.map((id) => college(db, collegeId).collection("facultyMembers").doc(id)));
    for (const s of snaps) {
      const d = s.data() as { userUid?: string; status?: string } | undefined;
      if (d?.userUid && (!d.status || d.status === "ACTIVE")) out.set(s.id, d.userUid);
    }
  }
  return out;
}

async function send(db: Firestore, collegeId: string, alerts: TimedAlert[], facultyUids: Map<string, string>): Promise<number> {
  let sent = 0;
  for (const a of alerts) {
    const uid = a.uid ?? (a.facultyId ? facultyUids.get(a.facultyId) : undefined);
    if (!uid) continue;
    try {
      // Created under its dedupe key: a later run seeing the same period / leave / day is a no-op (and not pushed again).
      const created = await emitWorkflowNotification({
        db, collegeId, toUid: uid, type: a.type, title: a.title, message: a.message, link: a.link,
        entityType: a.entityType, entityId: a.entityId, dedupeKey: a.dedupeKey.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 400),
        actionable: false,
      });
      if (created) sent++;
    } catch (err) {
      console.error("[timedAlerts] notify failed", a.type, err);
    }
  }
  return sent;
}

export async function timedAlertsForCollege(db: Firestore, collegeId: string, now: Date, opts: { dryRun?: boolean } = {}): Promise<TimedAlertsResult> {
  if (process.env.TIMED_ALERTS === "off" && !opts.dryRun) return { sent: 0, considered: 0 };
  const nowMin = toMinutes(istTimeHHMM(now)) ?? 0;
  if (!inWindow(nowMin, ACTIVE_FROM, ACTIVE_UNTIL)) return { sent: 0, considered: 0 };
  const today = istDateKey(now);
  const alerts: TimedAlert[] = [];

  // 1. Substitute periods starting soon (leave in force: approved, or accepted by the substitute).
  const subs = await getSubstitutionEntries(db, collegeId, [today]);
  alerts.push(...substituteAlerts(subs, today, nowMin));

  // 1 + 2. Adjusted / swapped classes starting soon, and ones still not accepted.
  const adjSnap = await college(db, collegeId).collection("classAdjustments").where("date", "==", today).get();
  const adjs = adjSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdjustmentLike, "id"> & Pick<ClassAdjustment, "legs">) }));
  const { alerts: adjAlerts, hodNeeded } = adjustmentAlerts(adjs, today, nowMin);
  alerts.push(...adjAlerts);
  for (const h of hodNeeded) {
    const hods = new Set<string>();
    for (const dept of h.departments) for (const uid of await getDepartmentHeadUids(db, collegeId, dept)) hods.add(uid);
    for (const uid of hods) {
      const { dedupeBase, ...rest } = h.alert;
      alerts.push({ ...rest, uid, dedupeKey: `${dedupeBase}_${uid}` });
    }
  }

  // 5. The students of a changed class, one period before it (and when a change they were told about is cancelled).
  const students = await studentClassChangeAlerts(db, collegeId, { now, today, nowMin, dayIndex: istDayOfWeek(now), adjustments: adjs, substitutes: subs, dryRun: opts.dryRun })
    .catch((err) => { console.error("[timedAlerts] student class changes failed", collegeId, err); return { sent: 0, preview: [] }; });

  // 3. Leaves starting tomorrow still waiting for a decision (about 4 PM, once).
  if (inWindow(nowMin, LEAVE_REMINDER_FROM, LEAVE_REMINDER_UNTIL)) alerts.push(...(await leaveReminders(db, collegeId, now)));

  // 4. Checked in, not checked out, 15 minutes after the End Time.
  alerts.push(...(await checkOutReminders(db, collegeId, now, today, nowMin)));

  if (!alerts.length) return { sent: students.sent, considered: students.preview.length, ...(opts.dryRun ? { preview: students.preview } : {}) };
  const facultyUids = await uidsOfFaculty(db, collegeId, alerts.map((a) => a.facultyId ?? ""));
  if (opts.dryRun) {
    const preview = alerts.flatMap((a) => {
      const toUid = a.uid ?? (a.facultyId ? facultyUids.get(a.facultyId) : undefined);
      return toUid ? [{ toUid, type: a.type, title: a.title, message: a.message, link: a.link }] : [];
    });
    return { sent: 0, considered: alerts.length + students.preview.length, preview: [...preview, ...students.preview] };
  }
  return { sent: (await send(db, collegeId, alerts, facultyUids)) + students.sent, considered: alerts.length };
}

async function leaveReminders(db: Firestore, collegeId: string, now: Date): Promise<TimedAlert[]> {
  const tomorrow = istDateKey(new Date(now.getTime() + 24 * 3600_000));
  const start = istMidnightUTC(new Date(now.getTime() + 24 * 3600_000));
  // A day of slack either side: leave dates are stored as instants that can sit a few hours off IST midnight.
  const snap = await college(db, collegeId).collection("leaveRequests")
    .where("fromDate", ">=", Timestamp.fromMillis(start.getTime() - 12 * 3600_000))
    .where("fromDate", "<", Timestamp.fromMillis(start.getTime() + 36 * 3600_000))
    .get();
  const undecided = new Set<string>(UNDECIDED_LEAVE_STATUSES);
  const out: TimedAlert[] = [];
  let principals: string[] | null = null;
  let vps: string[] | null = null;
  for (const d of snap.docs) {
    const l = d.data() as { status?: string; fromDate?: Timestamp; uid?: string; employeeName?: string; leaveTypeCode?: string; department?: string; unitRoute?: { headUid?: string }; approverPost?: { seatId: string } };
    if (!l.status || !undecided.has(l.status) || !l.fromDate) continue;
    if (istDateKey(l.fromDate.toDate()) !== tomorrow) continue;
    const tier = approverTierOf(l.status, !!l.unitRoute?.headUid);
    let approvers: string[] = [];
    const holder = tier && l.approverPost ? await postHolder(db, collegeId, l.approverPost.seatId) : null;
    if (holder) approvers = [holder.uid];
    else if (tier === "UNIT_HEAD") approvers = [l.unitRoute!.headUid!];
    else if (tier === "HOD") approvers = l.department ? await getDepartmentHeadUids(db, collegeId, l.department) : [];
    else if (tier === "PRINCIPAL") approvers = principals ??= (await findUsersByRoles(db, collegeId, ["PRINCIPAL"])).map((u) => u.id);
    else if (tier === "VICE_PRINCIPAL") approvers = vps ??= (await findUsersByRoles(db, collegeId, ["VICE_PRINCIPAL"])).map((u) => u.id);
    for (const uid of new Set(approvers)) {
      if (uid === l.uid) continue;
      out.push(leaveReminderFor({ id: d.id, employeeName: l.employeeName ?? "A faculty member", leaveTypeCode: l.leaveTypeCode, department: l.department }, dmy(tomorrow), uid, tier === "HOD" || tier === "UNIT_HEAD"));
    }
  }
  return out;
}

async function checkOutReminders(db: Firestore, collegeId: string, now: Date, today: string, nowMin: number): Promise<TimedAlert[]> {
  const end = await collegeEndTime(db, collegeId);
  const endMin = toMinutes(end);
  // Only in the reminder window after the college's End Time (a unit member is then judged on their own End Time).
  if (endMin === null || nowMin < endMin + CHECK_OUT_AFTER_MINUTES || nowMin >= endMin + CHECK_OUT_AFTER_MINUTES + CHECK_OUT_WINDOW_MINUTES) return [];
  // Records store `date` as midnight of the day on the server that wrote it (check-in: `new Date(y, m, d)` = UTC midnight
  // on Vercel; some writers use IST midnight, 18:30 UTC the day before). One range covers both and no other day.
  const utcMidnight = Date.parse(`${today}T00:00:00Z`);
  const snap = await college(db, collegeId).collection("attendanceRecords")
    .where("date", ">=", Timestamp.fromMillis(utcMidnight - 6 * 3600_000))
    .where("date", "<=", Timestamp.fromMillis(utcMidnight + 3600_000)).get();
  const out: TimedAlert[] = [];
  for (const d of snap.docs) {
    const r = d.data() as { checkIn?: string | null; checkOut?: string | null; status?: string; suspendedDay?: string };
    if (!r.checkIn || r.checkOut || r.suspendedDay === "MAY") continue;
    if (r.status && !["PRESENT", "HALF_DAY"].includes(r.status)) continue;
    const uid = d.id.endsWith(`_${today}`) ? d.id.slice(0, -(today.length + 1)) : "";
    if (!uid) continue;
    const mine = await personEndTime(db, collegeId, uid).catch(() => end);
    if (!checkOutDue(mine ?? end, nowMin)) continue;
    out.push(checkOutReminder(uid, today, mine ?? end ?? ""));
  }
  return out;
}

/**
 * Every college, one after another; a failing college does not stop the others. `only` = just this college (a test on
 * a Test college); `dryRun` = work everything out and return it, write nothing.
 */
export async function runTimedAlerts(db: Firestore, now = new Date(), opts: { only?: string; dryRun?: boolean } = {}) {
  const out = { colleges: 0, sent: 0, failed: [] as string[], preview: [] as (NonNullable<TimedAlertsResult["preview"]>[number] & { collegeId: string })[] };
  if (process.env.TIMED_ALERTS === "off" && !opts.dryRun) return out;
  const nowMin = toMinutes(istTimeHHMM(now)) ?? 0;
  if (!inWindow(nowMin, ACTIVE_FROM, ACTIVE_UNTIL)) return out;
  const ids = opts.only ? [opts.only] : (await db.collection("colleges").select("name").get()).docs.map((d) => d.id);
  out.colleges = ids.length;
  for (const id of ids) {
    try {
      const r = await timedAlertsForCollege(db, id, now, { dryRun: opts.dryRun });
      out.sent += r.sent;
      for (const p of r.preview ?? []) out.preview.push({ ...p, collegeId: id });
    } catch (err) {
      console.error("[timedAlerts] college failed", id, err);
      out.failed.push(id);
    }
  }
  return out;
}
