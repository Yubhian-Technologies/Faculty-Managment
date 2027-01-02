export const dynamic = "force-dynamic";

import { istDateKey } from "@/lib/attendance/istTime";
import { suspendedDayOn } from "@/lib/attendance/suspendedDayServer";
import { suspendedDayRule } from "@/lib/attendance/suspendedDay";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { facultyDepartmentOf, getHolidayNameForDate } from "@/lib/leave/holidaysCount";
import { approvedLeavePartOn } from "@/lib/leave/leaveStatusToday";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { isSunday } from "@/lib/attendance/attendanceWindow";
import { isWorkingDayForRole } from "@/lib/attendance/workingDays";
import type { UserRole } from "@/types";

// Whether today is a declared holiday, the hardcoded Sunday rule (unless a
// Working Day override names this caller's own role - see
// academics/holidays/page.tsx and lib/attendance/workingDays.ts), or
// covered by the signed-in user's own approved leave - feeds the
// self-attendance pages' pre-Check-In banner (see SelfAttendancePage.tsx and
// its hod/panel/principal near-duplicates). check-in/route.ts re-checks all
// of this server-side regardless - this is purely so the UI can show the
// right message instead of a dead-end button.
export async function GET() {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "SPECIAL_FACULTY", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES);
    const db = getAdminDb();
    const today = new Date();

    const [holidayName, leavePart, isWorkingSunday] = await Promise.all([
      facultyDepartmentOf(db, session.collegeId, session.uid).then((dept) => getHolidayNameForDate(db, session.collegeId, today, dept)),
      approvedLeavePartOn(db, session.collegeId, session.uid, today),
      isSunday() ? isWorkingDayForRole(db, session.collegeId, today, session.role as UserRole) : Promise.resolve(false),
    ]);

    const suspendedDoc = await suspendedDayOn(db, session.collegeId, istDateKey(today));
    const { listed: suspended } = suspendedDayRule(suspendedDoc, session.uid);

    return NextResponse.json({
      ...(suspended ? { suspendedDay: suspended } : {}),
      // Everyone of the college that day: no Late, check out at any time (listed people also get `suspendedDay`).
      ...(suspendedDoc ? { classworkSuspended: { reason: suspendedDoc.reason ?? "" } } : {}),
      isSunday: isSunday() && !isWorkingSunday,
      isHoliday: !!holidayName,
      holidayName,
      // Whole day only - on a half-day leave the person checks in for the half they work (`leaveHalf` says which).
      // A day off is optional to work: the person may still check in with a reason (an Extra Day Worked).
      dayOffName: suspended ? null : holidayName ?? (isSunday() && !isWorkingSunday ? "Sunday" : null),
      isOnLeave: leavePart === "FULL",
      ...(leavePart === "FN" || leavePart === "AN" ? { leaveHalf: leavePart } : {}),
    });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/today-status GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
