export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { leavePartOn, partCovers, type LeaveDayPart } from "@/lib/leave/leaveDayParts";
import type { LeaveRequest } from "@/types/leave";

export interface ActiveLeaveEntry {
  /** Which part of today the leave takes: the whole day, the forenoon (till 1 PM) or the afternoon (from 1 PM). */
  part?: LeaveDayPart;
  id: string;
  uid: string;
  employeeName: string;
  department?: string;
  leaveTypeCode?: LeaveRequest["leaveTypeCode"];
  isOtherRequest?: boolean;
  fromDate: LeaveRequest["fromDate"];
  toDate: LeaveRequest["toDate"];
}

// Everyone currently on APPROVED leave that covers today - the "Active Now"
// module at the top of the Leave History tab (see ActiveLeaveNowCard.tsx),
// not folded into the register like a completed, historical entry. HOD gets
// their own department only; Principal/VP/College Office get the whole
// college, including non-departmental roles (no `department` filter - unlike
// absent-today's department-grouped counts, which those roles are invisible to).
export async function GET() {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");
    const db = getAdminDb();
    // "Right now" is judged in India time, to the minute: a forenoon half day is over at 1 PM, an afternoon one starts then.
    const now = new Date();
    const todayISO = istDateKey(now);
    const nowHM = istTimeHHMM(now);

    let hodDepts: string[] | undefined;
    if (session.role === "HOD") {
      hodDepts = await resolveHodDepartments(db, session.collegeId, session.uid);
      if (hodDepts.length === 0) return NextResponse.json({ entries: [] });
    }

    const snap = await REQUESTS_COL(session.collegeId, db).where("status", "==", "APPROVED").get();

    const entries: ActiveLeaveEntry[] = [];
    for (const doc of snap.docs) {
      const r = doc.data() as LeaveRequest;
      if (r.isLateAttendancePenalty) continue; // the late check-in CL deduction: not a day away
      if (hodDepts && (!r.department || !hodDepts.includes(r.department))) continue;
      const part = leavePartOn(r, todayISO);
      if (!part || !partCovers(part, nowHM)) continue;
      entries.push({
        part,
        id: doc.id,
        uid: r.uid,
        employeeName: r.employeeName,
        department: r.department,
        leaveTypeCode: r.leaveTypeCode,
        isOtherRequest: r.isOtherRequest,
        fromDate: r.fromDate,
        toDate: r.toDate,
      });
    }
    entries.sort((a, b) => a.employeeName.localeCompare(b.employeeName));

    return NextResponse.json({ entries });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave-history-report/active-now GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
