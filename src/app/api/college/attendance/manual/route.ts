export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope, canHodManageFacultyDepartment } from "@/lib/departments/scope";
import { isManualEditWindowOpen, MANUAL_EDIT_WINDOW_CLOSED_MESSAGE } from "@/lib/attendance/attendanceWindow";
import { unitLabelForHeadRole, isCollegeStaffUnitHead, isHodOrUnitHead, COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { isOnApprovedLeaveToday } from "@/lib/leave/leaveStatusToday";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { istDateFromParts, istMidnightUTC } from "@/lib/attendance/istTime";
import { ROLE_DASHBOARD_PATHS } from "@/types/core";
import { writeManualMark } from "@/lib/attendance/manualMark";
import { resolveUnitRoute } from "@/lib/functionalUnits/leaveRoute";

// Where a person's own "My Attendance" page lives, by role - used to build
// the notification link when someone else marks their attendance for them.
// Every unit head/staff role's own dashboard follows the same
// `<dashboardPath>/attendance` convention (see ROLE_DASHBOARD_PATHS), so only
// HOD and COLLEGE_STAFF (whose "My Attendance" page isn't at their bare
// dashboard root - PANEL_MEMBER shares COLLEGE_STAFF's default) need a
// special case.
function attendancePathForRole(role: string | undefined): string {
  switch (role) {
    case "HOD": return "/hod/attendance";
    case "COLLEGE_STAFF": return "/college-staff/attendance";
    default:
      if (role && isCollegeStaffUnitHead(role)) {
        return `${ROLE_DASHBOARD_PATHS[role as keyof typeof ROLE_DASHBOARD_PATHS]}/attendance`;
      }
      return "/panel/attendance";
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function parseDocDate(dateStr: string): { date: Date; docSuffix: string } {
  const [y, m, d] = dateStr.split("-").map(Number);
  return { date: istDateFromParts(y, m, d), docSuffix: dateStr };
}

// Lets someone mark or correct check-in/check-out for a person one tier
// below them who can't complete the self-attendance flow themselves - most
// commonly, they checked in on campus, then left for official work and can
// no longer pass the on-campus geofence to check out. Mirrors the
// face-registration reset cascade (see .../face-registration/reset):
//   - HOD marks a same-department Faculty member.
//   - PRINCIPAL/VICE_PRINCIPAL marks an HOD in their own college.
// A required reason is stored as the record's remarks; source flips to
// "MANUAL" with markedBy set to the marker, so this is always
// distinguishable from a real face+location-verified self check-in/out.
// Every call writes an AuditLog entry (ATTENDANCE_MARKED for a brand-new
// record, ATTENDANCE_CORRECTED for an existing one) and notifies the person
// whose attendance was marked.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", ...COLLEGE_STAFF_UNIT_HEAD_ROLES);
    const body = (await readJsonBody(request)) as {
      facultyId?: string;
      date?: string;
      checkIn?: string;
      checkOut?: string;
      reason?: string;
    };

    const facultyId = body.facultyId?.trim();
    const date = body.date?.trim();
    const checkIn = body.checkIn?.trim() || undefined;
    const checkOut = body.checkOut?.trim() || undefined;
    const reason = body.reason?.trim();

    if (!facultyId || !date || !DATE_RE.test(date)) {
      return NextResponse.json({ error: "facultyId and a valid date (YYYY-MM-DD) are required" }, { status: 400 });
    }
    if (!checkIn && !checkOut) {
      return NextResponse.json({ error: "Provide a check-in time, a check-out time, or both" }, { status: 400 });
    }
    if ((checkIn && !TIME_RE.test(checkIn)) || (checkOut && !TIME_RE.test(checkOut))) {
      return NextResponse.json({ error: "Times must be in HH:MM (24h) format" }, { status: 400 });
    }
    if (!reason) {
      return NextResponse.json({ error: "Enter a reason." }, { status: 400 });
    }

    // Nobody corrects their own, whatever seat they hold (an HOD on a faculty login would pass as their own faculty).
    if (facultyId === session.uid) {
      return NextResponse.json({ error: "You can't correct your own attendance." }, { status: 403 });
    }

    const { date: docDate, docSuffix } = parseDocDate(date);
    // India's own calendar day - a fixed IST-midnight instant regardless of
    // which host timezone runs this comparison.
    const todayStart = istMidnightUTC(new Date());
    if (docDate > todayStart) {
      return NextResponse.json({ error: "Cannot mark attendance for a future date" }, { status: 400 });
    }
    if (!isManualEditWindowOpen(docDate)) {
      return NextResponse.json({ error: MANUAL_EDIT_WINDOW_CLOSED_MESSAGE }, { status: 403 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    const targetSnap = await collegeRef.collection("users").doc(facultyId).get();
    if (!targetSnap.exists) {
      return NextResponse.json({ error: "Person not found. The record may have been deleted." }, { status: 404 });
    }
    const target = targetSnap.data() as { name?: string; department?: string; role?: string };

    // A day already covered by approved leave isn't an attendance day at all.
    // The person's own check-in has always refused it (check-in/route.ts), but
    // this route - the HOD/Principal marking on someone's behalf - did not, so
    // the same day could still be recorded as Present/Absent from the roster
    // and end up contradicting the approved leave it sits inside.
    // Checked against the record's own date rather than today, since this
    // route can correct any day in the open window.
    if (await isOnApprovedLeaveToday(db, session.collegeId, facultyId, docDate)) {
      return NextResponse.json(
        { error: `${target.name ?? "This person"} is on approved leave on this date — attendance cannot be marked.` },
        { status: 409 }
      );
    }

    // Office-Only Faculty (lib/faculty/officeOnly.ts): their attendance is the College Office's (or the Principal's /
    // VP's) to mark, never the HOD's.
    const targetOfficeOnly = target.role === "PANEL_MEMBER" && !!(await officeOnlyBlock(db, session.collegeId, { uid: facultyId }));
    if (session.role === "HOD") {
      if (target.role !== "PANEL_MEMBER") {
        return NextResponse.json({ error: "You can only mark attendance for Faculty" }, { status: 403 });
      }
      if (targetOfficeOnly) {
        return NextResponse.json({ error: `The College Office marks attendance for ${target.name ?? "this faculty member"}.` }, { status: 403 });
      }
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!canHodManageFacultyDepartment(scope, target.department ?? "")) {
        return NextResponse.json(
          { error: "You can only mark attendance for faculty in your department" },
          { status: 403 }
        );
      }
      // A Functional Unit member's attendance is with their unit head; the HOD views it only (Principal / VP may still mark).
      const unitRoute = await resolveUnitRoute(db, session.collegeId, facultyId);
      if (unitRoute) {
        return NextResponse.json(
          { error: `${target.name ?? "This faculty member"} works in ${unitRoute.unitName} - their unit head (${unitRoute.headName}) corrects their attendance.`, code: "WITH_UNIT_HEAD" },
          { status: 403 }
        );
      }
    } else if (session.role === "COLLEGE_OFFICE" && targetOfficeOnly) {
      // The College Office marks Office-Only Faculty.
    } else if (session.role === "COLLEGE_OFFICE" && target.role === "COLLEGE_STAFF") {
      // ... and every supporting staff member of the college: office units (Exam Cell, IQAC ...), centrally managed
      // staff and a department's staff alike (the HOD never marks supporting staff).
    } else if (isCollegeStaffUnitHead(session.role)) {
      // Unit head - marks a COLLEGE_STAFF member belonging to their own unit
      // (same department-string link as attendance/route.ts).
      if (target.role !== "COLLEGE_STAFF" || target.department !== unitLabelForHeadRole(session.role)) {
        return NextResponse.json({ error: "You can only mark attendance for staff in your unit" }, { status: 403 });
      }
    } else {
      // PRINCIPAL / VICE_PRINCIPAL - one tier up, marks an HOD or a unit head in the same college, and any supporting
      // staff member (office units such as Exam Cell / IQAC have no one else above them to mark their attendance).
      if (!isHodOrUnitHead(target) && !targetOfficeOnly && target.role !== "COLLEGE_STAFF") {
        return NextResponse.json({ error: "You can only mark attendance for an HOD, a unit head or supporting staff" }, { status: 403 });
      }
    }

    const markerSnap = await collegeRef.collection("users").doc(session.uid).get();
    const markerName = (markerSnap.data() as { name?: string } | undefined)?.name ?? "";

    const markerLabel =
      session.role === "HOD" ? "Your HOD"
      : session.role === "PRINCIPAL" ? "Your Principal"
      : session.role === "VICE_PRINCIPAL" ? "Your Vice Principal"
      : `Your ${unitLabelForHeadRole(session.role) ?? "unit head"}`;
    const result = await writeManualMark({
      db, collegeId: session.collegeId, facultyId, target, docDate, docSuffix, checkIn, checkOut, reason,
      marker: { uid: session.uid, name: markerName, label: markerLabel },
      attendancePath: attendancePathForRole(target.role),
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ record: result.record });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/manual POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
