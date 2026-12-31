export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveEmployeeIdentity } from "@/lib/leave/identity";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { getHolidayDateKeys } from "@/lib/leave/holidaysCount";
import { buildPeriodCoverage } from "@/lib/leave/periodCoverage";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { uncoveredPeriods } from "@/lib/leave/needsCover";
import type { LeaveRequest } from "@/types/leave";

// Which of a teaching faculty member's periods fall within a leave date
// range, and who's free to cover each one - see lib/leave/periodCoverage.ts.
// Two callers:
//  - The requester themselves, filling out the Apply form for a standard
//    leave type (CL/SL/SCL/EL/OD) - pass fromDate/toDate, resolved against
//    the caller's own identity/department.
//  - An HOD optionally adjusting/replacing periods on an already-submitted
//    "Other" request while tagging it paid/unpaid - pass requestId, resolved
//    against that request's own uid/department/dates instead. Only that
//    request's own department HOD may do this (same guard as the PENDING_HOD
//    stage in applications/[id]/route.ts).
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
      "COLLEGE_OFFICE", "ACCOUNTS", "FINANCE", "COLLEGE_STAFF",
      "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
      "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT"
    );
    const url = new URL(request.url);
    const requestId = url.searchParams.get("requestId");
    const db = getAdminDb();

    let targetUid: string;
    let fromDate: Date;
    let toDate: Date;
    let department: string | undefined;
    let storedReq: LeaveRequest | null = null;
    let storedSpan: { isHalfDay?: boolean; halfDaySession?: "FN" | "AN"; firstDayHalf?: "AN"; lastDayHalf?: "FN" } | null = null;

    if (requestId) {
      const snap = await REQUESTS_COL(session.collegeId, db).doc(requestId).get();
      if (!snap.exists) return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
      const req = { id: snap.id, ...snap.data() } as LeaveRequest;
      storedReq = req;
      // Either the department's own HOD (adjusting/replacing periods on an
      // "Other" request), or the requester themselves (re-picking a
      // substitute who declined - see REVISE_ADJUSTMENT in
      // applications/[id]/route.ts).
      if (req.uid !== session.uid && session.role !== "PRINCIPAL" && session.role !== "VICE_PRINCIPAL") {
        if (session.role !== "HOD") {
          return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
        }
        const hodDepts = await resolveHodDepartments(db, session.collegeId, session.uid);
        if (!req.department || !hodDepts.includes(req.department)) {
          return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
        }
      }
      targetUid = req.uid;
      department = req.department;
      fromDate = (req.fromDate as unknown as { toDate(): Date }).toDate();
      toDate = (req.toDate as unknown as { toDate(): Date }).toDate();
      storedSpan = { isHalfDay: req.isHalfDay, halfDaySession: req.halfDaySession, firstDayHalf: req.firstDayHalf, lastDayHalf: req.lastDayHalf };
    } else {
      const fromDateStr = url.searchParams.get("fromDate");
      const toDateStr = url.searchParams.get("toDate");
      if (!fromDateStr || !toDateStr) {
        return NextResponse.json({ error: "fromDate and toDate (or requestId) are required" }, { status: 400 });
      }
      fromDate = new Date(fromDateStr);
      toDate = new Date(toDateStr);
      if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime()) || toDate < fromDate) {
        return NextResponse.json({ error: "Invalid date range" }, { status: 400 });
      }
      targetUid = session.uid;
      const identity = await resolveEmployeeIdentity(db, session.collegeId, session.uid);
      department = identity?.department;
    }

    if (!department) {
      return NextResponse.json({ periods: [] });
    }

    const facultyMemberId = await resolveFacultyMemberId(db, session.collegeId, targetUid);
    const holidayDates = await getHolidayDateKeys(db, session.collegeId, fromDate, toDate, department);
    // The leave's half days narrow the periods to cover: from the stored request, or the form's current choice
    // (?halfDay=FN|AN for one date, ?firstDayHalf=AN / ?lastDayHalf=FN for a range).
    const q = url.searchParams;
    const span = storedSpan ?? {
      isHalfDay: q.get("halfDay") === "FN" || q.get("halfDay") === "AN",
      halfDaySession: (q.get("halfDay") === "AN" ? "AN" : "FN") as "FN" | "AN",
      firstDayHalf: q.get("firstDayHalf") === "AN" ? "AN" as const : undefined,
      lastDayHalf: q.get("lastDayHalf") === "FN" ? "FN" as const : undefined,
    };
    const periods = await buildPeriodCoverage(
      db, session.collegeId, facultyMemberId, department, fromDate, toDate, holidayDates,
      { excludeRequestId: requestId ?? undefined, span }
    );

    // Of a stored leave's classes, the ones with no substitute yet (named or waiting for acceptance) are marked, so the
    // HOD / Principal sees what still needs cover. Read only; classes that already have one are listed as before.
    if (storedReq) {
      const open = new Set(uncoveredPeriods(periods, storedReq));
      // The substitute already named for a class, so the picker shows it (the caller may hold only a summary of the leave).
      const named = new Map((storedReq.periodSubstitutions ?? []).map((s) => [`${s.date}|${s.timetableSlotId}`, s.substituteFacultyId]));
      return NextResponse.json({ periods: periods.map((p) => {
        const current = [p, ...(p.classSlots ?? [])].map((s) => named.get(`${p.date}|${s.timetableSlotId}`)).find(Boolean);
        return { ...p, ...(open.has(p) ? { needsCover: true } : {}), ...(current ? { currentSubstituteId: current } : {}) };
      }) });
    }
    return NextResponse.json({ periods });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/period-coverage GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
