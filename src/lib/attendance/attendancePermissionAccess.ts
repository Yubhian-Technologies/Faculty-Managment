import type { Firestore } from "firebase-admin/firestore";
import { facultyManageableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";
import { isHodOrUnitHead } from "@/lib/attendance/collegeStaffUnits";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { getFacultyPeriodsForDate } from "@/lib/timetable/currentPeriod";
import { ROLE_DASHBOARD_PATHS } from "@/types/core";
import { officeOnlySetOrNone } from "@/lib/faculty/officeOnly";
import { getDepartmentHeadUids, notify, notifyRole } from "@/lib/notify";
import { addDays, weekdayOf } from "./attendancePermission";

// Who may give whom an Attendance Permission: the HOD - faculty (PANEL_MEMBER) of their OWN department and its
// sub-departments (facultyManageableDepartmentNames - never a branch they only coordinate); the Principal /
// VP (College Admin included) - any faculty member, an HOD or a unit head.

export interface Person { uid: string; name: string; department: string; role: string }

type Scope = Awaited<ReturnType<typeof getHodDepartmentScope>>;

export async function grantScope(db: Firestore, collegeId: string, session: { uid: string; role: string }): Promise<Scope | null> {
  return session.role === "HOD" ? getHodDepartmentScope(db, collegeId, session.uid) : null;
}

export function canRequestPermission(user: { role?: string; seatRoles?: string[] }): boolean {
  return user.role === "PANEL_MEMBER" || isHodOrUnitHead(user);
}

export function canGrantTo(
  session: { uid: string; role: string },
  scope: Scope | null,
  target: { uid?: string; role?: string; department?: string },
  officeOnlyUids?: Set<string> | null,
): boolean {
  if (target.uid && target.uid === session.uid) return false; // never to oneself
  if (session.role === "HOD") {
    if (target.uid && officeOnlyUids?.has(target.uid)) return false;
    return target.role === "PANEL_MEMBER" && inOwnDepartments(scope, target.department);
  }
  if (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") {
    return target.role === "PANEL_MEMBER" || isHodOrUnitHead(target as { role?: string; department?: string });
  }
  return false;
}

/** Everyone the caller may give a permission to (active logins), by name. */
export async function grantablePeople(db: Firestore, collegeId: string, session: { uid: string; role: string }, scope: Scope | null): Promise<Person[]> {
  const [snap, officeOnly] = await Promise.all([
    db.collection("colleges").doc(collegeId).collection("users").get(),
    session.role === "HOD" ? officeOnlySetOrNone(db, collegeId) : Promise.resolve(null),
  ]);
  return snap.docs
    .map((d) => ({ uid: d.id, ...(d.data() as { name?: string; department?: string; role?: string; isActive?: boolean }) }))
    // Office-Only Faculty belong to the College Office: the Principal / VP give their permissions, not the HOD.
    .filter((u) => u.isActive !== false && canGrantTo(session, scope, u) && !officeOnly?.uids.has(u.uid))
    .map((u) => ({ uid: u.uid, name: u.name ?? "", department: u.department ?? "", role: u.role ?? "" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The HOD's own department + sub-departments (the same faculty as their daily attendance list). */
function inOwnDepartments(scope: Scope | null, department: string | undefined): boolean {
  return !!scope && !!department && facultyManageableDepartmentNames(scope).includes(department);
}

/** Whose permissions the caller sees in the list: the HOD - their own departments' faculty (excluding office-only); the
 *  Principal / VP - everyone. */
export function canSeePermission(
  session: { uid: string; role: string },
  scope: Scope | null,
  p: { uid?: string; department: string; role: string; grantedBy: string },
  officeOnlyUids?: Set<string> | null,
): boolean {
  if (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") return true;
  if (p.uid && (p.uid === session.uid || officeOnlyUids?.has(p.uid))) return false;
  return p.role === "PANEL_MEMBER" && inOwnDepartments(scope, p.department);
}

/** Notify the right approver(s) when a faculty member, HOD, or unit head submits a permission request. */
export async function notifyApproversOfRequest(
  db: Firestore,
  collegeId: string,
  requester: { uid: string; name: string; role: string; department: string; isOfficeOnly: boolean },
  title: string,
  message: string,
): Promise<void> {
  if (requester.role === "PANEL_MEMBER" && !requester.isOfficeOnly && requester.department) {
    const college = db.collection("colleges").doc(collegeId);
    const uids = new Set(await getDepartmentHeadUids(db, collegeId, requester.department));
    // Sub-departments: also notify the parent department's HOD(s), since they share approval scope.
    try {
      const deptSnap = await college.collection("departments").where("name", "==", requester.department).get();
      for (const doc of deptSnap.docs) {
        const parentId = (doc.data() as { parentDepartmentId?: string }).parentDepartmentId;
        if (!parentId) continue;
        const parentSnap = await college.collection("departments").doc(parentId).get();
        const parentName = (parentSnap.data() as { name?: string } | undefined)?.name;
        if (parentName) {
          for (const h of await getDepartmentHeadUids(db, collegeId, parentName)) uids.add(h);
        }
      }
    } catch { /* non-fatal */ }
    uids.delete(requester.uid);
    if (uids.size > 0) {
      for (const hodUid of uids) {
        await notify(db, collegeId, hodUid, "ATTENDANCE_PERMISSION", title, message, "/hod/faculty-attendance?tab=permissions");
      }
      return;
    }
  }
  const link = "/principal/attendance-report?tab=permissions";
  await Promise.all([
    notifyRole(db, collegeId, "PRINCIPAL", "ATTENDANCE_PERMISSION", title, message, link),
    notifyRole(db, collegeId, "VICE_PRINCIPAL", "ATTENDANCE_PERMISSION", title, message, link),
  ]);
}

/** For the Check Out From warning: the person's classes that run after that time on the permission's weekdays (each
 *  weekday read once, from its next date in the range). */
export async function classesAfter(
  db: Firestore, collegeId: string, uid: string, checkOutFrom: string, from: string, to: string, weekdays: number[], today: string,
): Promise<{ weekday: number; periodNumber: number; startTime: string; endTime: string; subjectName: string }[]> {
  const facultyId = await resolveFacultyMemberId(db, collegeId, uid);
  if (!facultyId) return [];
  const start = from > today ? from : today;
  const seen = new Set<number>();
  const out: { weekday: number; periodNumber: number; startTime: string; endTime: string; subjectName: string }[] = [];
  for (let d = start, i = 0; d <= to && i < 14 && seen.size < weekdays.length; d = addDays(d, 1), i++) {
    const w = weekdayOf(d);
    if (!weekdays.includes(w) || seen.has(w)) continue;
    seen.add(w);
    const periods = await getFacultyPeriodsForDate(db, collegeId, facultyId, d);
    for (const p of periods) {
      if (p.unavailableReason || !p.endTime || p.endTime <= checkOutFrom) continue;
      out.push({ weekday: w, periodNumber: p.slot.periodNumber, startTime: p.startTime, endTime: p.endTime, subjectName: p.slot.subjectName ?? "" });
    }
  }
  return out.sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
}

/** The person's own attendance page, for the notification link. */
export function attendancePageFor(role: string): string {
  if (role === "HOD") return "/hod/attendance";
  if (role === "PRINCIPAL" || role === "VICE_PRINCIPAL") return "/principal/attendance";
  if (role === "PANEL_MEMBER") return "/panel/attendance";
  const base = (ROLE_DASHBOARD_PATHS as Record<string, string | undefined>)[role];
  return base ? `${base}/attendance` : "/college-staff/attendance";
}
