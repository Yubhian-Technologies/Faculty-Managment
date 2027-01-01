import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { recordLateCheckIn, reverseLateCheckIn } from "@/lib/leave/lateAttendancePenalty";
import {
  coversDate, lateAfterWith, lateCountChange,
  type AttendancePermission, type DayPermissionSnapshot, type PermissionRangeValues, type PermissionStatus,
} from "./attendancePermission";

// Server side of Attendance Permissions (rules + description: attendancePermission.ts).

export const permissionsCol = (db: Firestore, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("attendancePermissions");

const VALID_STATUSES = new Set<PermissionStatus>(["PENDING", "ACTIVE", "REJECTED", "REVOKED", "CANCELLED"]);

function readRange(raw: unknown): PermissionRangeValues | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const s = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : "");
  const from = s("from");
  const to = s("to");
  if (!from || !to) return undefined;
  return {
    from,
    to,
    weekdays: Array.isArray(r.weekdays) ? (r.weekdays as unknown[]).map(Number) : [],
    checkInBy: s("checkInBy") || null,
    checkOutFrom: s("checkOutFrom") || null,
  };
}

export function readPermission(id: string, data: Record<string, unknown> | undefined): AttendancePermission {
  const d = data ?? {};
  const s = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : "");
  const rawStatus = s("status") as PermissionStatus;
  const status: PermissionStatus = VALID_STATUSES.has(rawStatus) ? rawStatus : "ACTIVE";
  const requestedRange = readRange(d.requestedRange);
  const decisionNote = s("decisionNote");
  const decidedBy = s("decidedBy");
  const decidedByName = s("decidedByName");
  const decidedAt = s("decidedAt");
  return {
    id, collegeId: s("collegeId"), uid: s("uid"), name: s("name"), department: s("department"), role: s("role"),
    from: s("from"), to: s("to"), weekdays: Array.isArray(d.weekdays) ? (d.weekdays as unknown[]).map(Number) : [],
    checkInBy: s("checkInBy") || null, checkOutFrom: s("checkOutFrom") || null, reason: s("reason"),
    status,
    ...(requestedRange ? { requestedRange } : {}),
    ...(decisionNote ? { decisionNote } : {}),
    ...(decidedBy ? { decidedBy } : {}),
    ...(decidedByName ? { decidedByName } : {}),
    ...(decidedAt ? { decidedAt } : {}),
    grantedBy: s("grantedBy"), grantedByName: s("grantedByName"), grantedByRole: s("grantedByRole"),
    createdAt: s("createdAt"), updatedAt: s("updatedAt"),
    history: Array.isArray(d.history) ? (d.history as AttendancePermission["history"]) : [],
  };
}

export async function activePermissionsOf(db: Firestore, collegeId: string, uid: string): Promise<AttendancePermission[]> {
  const snap = await permissionsCol(db, collegeId).where("uid", "==", uid).get();
  return snap.docs.map((d) => readPermission(d.id, d.data())).filter((p) => p.status === "ACTIVE");
}

/** The person's permission covering `dateISO` (null = none). Never blocks: a read failure = none. */
export async function permissionOn(db: Firestore, collegeId: string, uid: string, dateISO: string): Promise<AttendancePermission | null> {
  try {
    return (await activePermissionsOf(db, collegeId, uid)).find((p) => coversDate(p, dateISO)) ?? null;
  } catch (err) {
    console.warn("[attendancePermission permissionOn]", err);
    return null;
  }
}

/** A day's cut-off and snapshot when a permission covers it (check-in, a first manual mark). */
export function applyPermission(base: string, p: AttendancePermission | null): { lateAfter: string; snapshot: DayPermissionSnapshot | null } {
  if (!p) return { lateAfter: base, snapshot: null };
  return {
    lateAfter: lateAfterWith(base, p.checkInBy),
    snapshot: { id: p.id, checkInBy: p.checkInBy, checkOutFrom: p.checkOutFrom, baseLateAfter: base },
  };
}

const localDay = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };

/**
 * Re-judge a person's recorded days after a grant / edit / end: each day's cut-off follows the permission that now
 * covers it (or goes back to its own), and the "3 late = 0.5 CL" count follows (added, or taken back with its CL).
 * Days without a record are skipped (their check-in will read the permission). Returns how many days changed.
 */
export async function rejudgeDays(
  db: Firestore, collegeId: string, uid: string, dates: string[], collegeLateAfter: string,
): Promise<{ changed: number; lateRemoved: number; lateAdded: number }> {
  const out = { changed: 0, lateRemoved: 0, lateAdded: 0 };
  if (dates.length === 0) return out;
  const college = db.collection("colleges").doc(collegeId);
  const [perms, recs, userSnap] = await Promise.all([
    activePermissionsOf(db, collegeId, uid),
    db.getAll(...dates.map((d) => college.collection("attendanceRecords").doc(`${uid}_${d}`))),
    college.collection("users").doc(uid).get(),
  ]);
  const user = userSnap.data() as { name?: string; department?: string } | undefined;
  for (let i = 0; i < dates.length; i++) {
    const snap = recs[i];
    if (!snap.exists) continue;
    const rec = snap.data() as {
      checkIn?: string; source?: string; lateExcused?: unknown; permittedCheckInTime?: string; lateAfter?: string;
      attendancePermission?: DayPermissionSnapshot;
      holidayWork?: unknown;
      suspendedDay?: string;
    };
    // A holiday check-in has no cut-off at all, so a permission never changes it (and never adds a late count).
    if (rec.holidayWork || rec.suspendedDay) continue;
    // Already excused (a leave or short permission approved after check-in): keep its cut-off.
    if (rec.lateExcused) continue;
    const base = rec.attendancePermission?.baseLateAfter ?? rec.lateAfter ?? collegeLateAfter;
    const p = perms.find((x) => coversDate(x, dates[i])) ?? null;
    const { lateAfter, snapshot } = applyPermission(base, p);
    const sameSnap = JSON.stringify(rec.attendancePermission ?? null) === JSON.stringify(snapshot);
    if (rec.lateAfter === lateAfter && sameSnap) continue;
    const change = lateCountChange(rec, lateAfter, isLateCheckIn);
    await snap.ref.update({
      lateAfter,
      attendancePermission: snapshot ?? FieldValue.delete(),
      updatedAt: new Date(),
    });
    out.changed++;
    try {
      if (change === "REMOVE") { await reverseLateCheckIn(db, collegeId, uid, localDay(dates[i])); out.lateRemoved++; }
      if (change === "ADD") { await recordLateCheckIn(db, collegeId, uid, user?.name ?? "", user?.department ?? "", localDay(dates[i])); out.lateAdded++; }
    } catch (err) {
      console.error("[attendancePermission rejudge] late count", err);
    }
  }
  return out;
}
