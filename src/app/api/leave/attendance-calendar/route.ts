export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { canAccessLeaveProfile } from "@/lib/leave/access";
import { istMonthBounds, getISTParts } from "@/lib/attendance/istTime";
import { toAttendanceDate } from "@/lib/attendance/closeMissedCheckouts";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import type { AttendanceRecord, AttendanceStatus } from "@/types";

export interface LeaveCalendarDay {
  day: number;
  status: AttendanceStatus;
  late: boolean;
}

// One month of a single person's own attendance, reduced to just what the
// "My Leave" calendar (LeaveCalendar.tsx) needs to color a day - not the full
// attendance-report machinery (fillMissingDays' Absent synthesis, Working Day
// overrides, ...), since several roles with a Leave page (ACADEMICS, FINANCE,
// ...) never do self-attendance check-in at all and have no concept of
// "Absent" to synthesize. Only real attendanceRecords days are returned; a
// day with none is simply absent from the array.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
      "COLLEGE_OFFICE", "ACCOUNTS", "FINANCE", "COLLEGE_STAFF",
      "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
      "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT"
    );
    const { searchParams } = new URL(request.url);
    const targetUid = searchParams.get("uid") || session.uid;
    const nowIST = getISTParts();
    const year = parseInt(searchParams.get("year") ?? String(nowIST.year), 10);
    const month = parseInt(searchParams.get("month") ?? String(nowIST.month), 10);

    const db = getAdminDb();
    if (!(await canAccessLeaveProfile(db, session.collegeId, session.role, session.uid, targetUid))) {
      return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    }

    const { monthStart, monthEnd } = istMonthBounds(year, month);
    const snap = await db.collection("colleges").doc(session.collegeId).collection("attendanceRecords")
      .where("facultyId", "==", targetUid)
      .get();

    const inMonth = snap.docs
      .map((d) => d.data() as AttendanceRecord & { leaveApplicationId?: string })
      .map((rec) => ({ rec, date: toAttendanceDate(rec.date) }))
      .filter((r): r is { rec: (typeof r)["rec"]; date: Date } => !!r.date && r.date >= monthStart && r.date < monthEnd);

    // An approved leave is stored as ON_LEAVE whatever its type (lib/leave/attendanceSync.ts): On Duty shows as On Duty.
    const leaveIds = [...new Set(inMonth.flatMap(({ rec }) => (rec.status === "ON_LEAVE" && rec.leaveApplicationId ? [rec.leaveApplicationId] : [])))];
    const requests = db.collection("colleges").doc(session.collegeId).collection("leaveRequests");
    const leaves = leaveIds.length ? await db.getAll(...leaveIds.map((id) => requests.doc(id))) : [];
    const onDuty = new Set(leaves.filter((l) => l.get("leaveTypeCode") === "OD").map((l) => l.id));

    const days: LeaveCalendarDay[] = inMonth.map(({ rec, date }) => ({
      day: date.getDate(),
      status: rec.leaveApplicationId && onDuty.has(rec.leaveApplicationId) && rec.status === "ON_LEAVE" ? "ON_DUTY" : rec.status,
      late: rec.status === "PRESENT" && isLateCheckIn(rec.checkIn, rec.permittedCheckInTime, rec.lateAfter),
    }));

    return NextResponse.json({ days });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/attendance-calendar GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
