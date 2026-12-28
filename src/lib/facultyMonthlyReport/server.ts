import type { Firestore } from "firebase-admin/firestore";
import { buildRosterMonthlySummary, type ExportRosterMember } from "@/lib/attendance/rosterMonthlyExport";
import { computeMonthlyLeaveSummary } from "@/lib/leave/monthlySummary";
import {
  EMPTY_CLASSES, EMPTY_PERMISSIONS, monthBounds, REPORT_LEAVE_TYPES, tallyClasses, tallyPermissions,
  type FacultyMonthlyRow, type PermissionRequestLite, type SessionLite, type StandingPermissionLite,
} from "./rules";

const IN_LIMIT = 30;
const LEAVE_PARALLEL = 8;

const ROLE_LABEL: Record<string, string> = { PANEL_MEMBER: "Faculty", HOD: "HOD" };

const chunk = <T,>(list: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
};

export interface FacultyMonthlyResult {
  rows: FacultyMonthlyRow[];
  /** Parts that could not be read for some people - their figures show 0 and the page says so. */
  notes: string[];
}

export async function loadFacultyMonthlyReport(
  db: Firestore,
  collegeId: string,
  roster: ExportRosterMember[],
  year: number,
  month: number
): Promise<FacultyMonthlyResult> {
  const notes: string[] = [];
  if (roster.length === 0) return { rows: [], notes };
  const college = db.collection("colleges").doc(collegeId);
  const { from, to } = monthBounds(year, month);
  const uids = roster.map((m) => m.uid);
  const uidSet = new Set(uids);

  // Student attendance sessions of the month, by poster. Uses the existing (status, facultyId, date) index.
  const sessionsPart = Promise.all(
    chunk(uids, IN_LIMIT).map(async (group) => {
      const snap = await college.collection("studentAttendance")
        .where("status", "==", "SUBMITTED").where("facultyId", "in", group).where("date", ">=", from).where("date", "<=", to)
        .select("facultyId", "status", "substituteForFacultyId", "classAdjustment", "lateMark", "markedOffline", "postedBy")
        .get();
      return snap.docs.map((d) => d.data() as SessionLite);
    })
  ).then((parts) => tallyClasses(parts.flat()));

  // Single-field ranges / equality only, so no new index; the roster narrows them in memory.
  const permissionsPart = Promise.all([
    college.collection("permissionRequests").where("date", ">=", from).where("date", "<=", to).get(),
    college.collection("attendancePermissions").where("status", "==", "ACTIVE").get(),
  ]).then(([requests, standing]) =>
    tallyPermissions(
      requests.docs.map((d) => d.data() as PermissionRequestLite).filter((r) => r.uid && uidSet.has(r.uid)),
      standing.docs.map((d) => d.data() as StandingPermissionLite).filter((p) => p.uid && uidSet.has(p.uid)),
      from, to
    )
  );

  const attendancePart = buildRosterMonthlySummary(db, collegeId, roster, year, month);

  const leaveByUid = new Map<string, Awaited<ReturnType<typeof computeMonthlyLeaveSummary>>>();
  const leavePart = (async () => {
    const failed: string[] = [];
    for (const group of chunk(roster, LEAVE_PARALLEL)) {
      await Promise.all(group.map(async (m) => {
        try { leaveByUid.set(m.uid, await computeMonthlyLeaveSummary(db, collegeId, m.uid, year, month)); }
        catch (err) { console.error("[facultyMonthlyReport] leave", m.uid, err); failed.push(m.name); }
      }));
    }
    if (failed.length) notes.push(`Leave could not be read for ${failed.length} ${failed.length === 1 ? "person" : "people"}: ${failed.slice(0, 5).join(", ")}${failed.length > 5 ? " ..." : ""}. Shown as 0.`);
  })();

  const [classes, permissions, attendance] = await Promise.all([sessionsPart, permissionsPart, attendancePart, leavePart]);
  const attendanceByUid = new Map(attendance.map((a) => [a.facultyId, a]));

  const rows = roster.map((m): FacultyMonthlyRow => {
    const a = attendanceByUid.get(m.uid);
    const leave = leaveByUid.get(m.uid);
    const leaveByType: FacultyMonthlyRow["leaveByType"] = {};
    let leaveTotal = 0;
    for (const code of REPORT_LEAVE_TYPES) {
      const taken = leave?.types[code]?.taken ?? 0;
      leaveByType[code] = taken;
      if (code !== "OD") leaveTotal += taken;
    }
    const otherLeave = leave?.otherDays ?? 0;
    return {
      uid: m.uid,
      name: m.name,
      department: m.department,
      role: ROLE_LABEL[m.role] ?? m.role,
      workingDays: a ? Math.max(0, a.totalDays - a.holiday) : 0,
      present: a?.present ?? 0,
      absent: a?.absent ?? 0,
      pending: a?.pending ?? 0,
      halfDay: a?.halfDay ?? 0,
      onLeave: a?.onLeave ?? 0,
      onDuty: a?.onDuty ?? 0,
      lateArrivals: a?.lateArrivals ?? 0,
      leaveByType,
      otherLeave,
      lopDays: leave?.lopDays ?? 0,
      leaveTotal: leaveTotal + otherLeave,
      permissions: permissions.get(m.uid) ?? { ...EMPTY_PERMISSIONS },
      classes: classes.get(m.uid) ?? { ...EMPTY_CLASSES },
    };
  });
  rows.sort((x, y) => x.department.localeCompare(y.department) || x.name.localeCompare(y.name));
  return { rows, notes };
}
