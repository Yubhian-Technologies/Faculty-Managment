export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { istDateKey } from "@/lib/attendance/istTime";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { effectiveStatus } from "@/lib/attendance/pendingDay";
import { toAttendanceDate } from "@/lib/attendance/closeMissedCheckouts";
import { loadRosterFilledDays } from "@/lib/attendance/rosterMonthlyExport";
import { HEAD_ROLES, failure } from "@/lib/officeUnits/attendanceHttp";
import { decidingOfficeUnits, loadUnitConfigs, unitMembers } from "@/lib/officeUnits/server";
import { shiftTrends, type DayRecord } from "@/lib/officeUnits/shiftTrends";
import { getAdminDb } from "@/lib/firebase/admin";

const MANAGERS = ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE"];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** One shift of a unit for a month: its people and how each day went. The unit's head, or whoever manages units. */
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...HEAD_ROLES, "PRINCIPAL", "VICE_PRINCIPAL");
    const params = new URL(request.url).searchParams;
    const unit = params.get("unit") ?? "";
    const shiftId = params.get("shift") ?? "";
    const today = istDateKey();
    const month = params.get("month") || today.slice(0, 7);
    if (!MONTH_RE.test(month)) return NextResponse.json({ error: "Select a month." }, { status: 400 });

    const db = getAdminDb();
    const deciding = await decidingOfficeUnits(db, session.collegeId, session.uid);
    if (!MANAGERS.includes(session.role) && !deciding.headed.includes(unit)) {
      return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    }

    const config = (await loadUnitConfigs(db, session.collegeId))[unit];
    const shift = config?.shifts?.find((s) => s.id === shiftId);
    if (!shift) return NextResponse.json({ error: "Shift not found. It may have been removed." }, { status: 404 });

    // Anyone put on this shift, for every day or for a weekday; never an absent head a stand-in is covering.
    const members = (await unitMembers(db, session.collegeId, unit)).filter((m) =>
      !deciding.standingInFor?.includes(m.uid) &&
      (config?.shiftOf?.[m.uid] === shiftId || Object.values(config?.weekShiftOf?.[m.uid] ?? {}).includes(shiftId)));

    const [year, m] = month.split("-").map(Number);
    const filled = await loadRosterFilledDays(db, session.collegeId, members.map((p) => ({ uid: p.uid, name: p.name, department: unit, role: "COLLEGE_STAFF" })), year, m);
    const records = new Map<string, DayRecord[]>(members.map((p) => [p.uid, (filled.get(p.uid) ?? []).flatMap((rec) => {
      const date = toAttendanceDate(rec.date);
      if (!date) return [];
      return [{
        date: istDateKey(date), status: effectiveStatus(rec),
        ...(rec.checkIn ? { checkIn: rec.checkIn } : {}), ...(rec.checkOut ? { checkOut: rec.checkOut } : {}),
        // A holiday worked has no cut-off.
        ...(!(rec as { holidayWork?: unknown }).holidayWork && isLateCheckIn(rec.checkIn, rec.permittedCheckInTime, rec.lateAfter) ? { late: true } : {}),
      }];
    })]));

    return NextResponse.json({ unit, shift, month, today, ...shiftTrends({ shiftId, config, month, today, members, records }) });
  } catch (err) {
    return failure(err, "college/office-units/shifts GET");
  }
}
