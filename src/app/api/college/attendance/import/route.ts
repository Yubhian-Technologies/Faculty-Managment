export const dynamic = "force-dynamic";

import { SUSPENDED_LATE_AFTER } from "@/lib/attendance/suspendedDay";
import { loadSuspendedDays } from "@/lib/attendance/suspendedDayServer";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { isCollegeStaffUnitHead, unitLabelForHeadRole, COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { collegeLateAfter } from "@/lib/attendance/attendanceTimingsServer";
import { personLateAfter } from "@/lib/functionalUnits/attendanceSettings";
import { weekdayKey } from "@/lib/officeUnits/config";
import { mapLimit } from "@/lib/firestore/sharedReads";
import { lateAfterOn } from "@/lib/attendance/shortPermissionLate";
import { recordLateCheckIn } from "@/lib/leave/lateAttendancePenalty";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { istDateFromParts, istMidnightUTC } from "@/lib/attendance/istTime";
import { ATTENDANCE_STATUS_LABELS } from "@/types";
import type { AttendanceStatus, UserRole } from "@/types";

type ImportRow = {
  employeeId?: string;
  date?: string;
  status?: string;
  checkIn?: string;
  checkOut?: string;
  remarks?: string;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// Accepts either the raw status code ("PRESENT") or its human label
// ("Present") from the file, case/space-insensitive.
const STATUS_BY_INPUT = new Map<string, AttendanceStatus>();
(Object.keys(ATTENDANCE_STATUS_LABELS) as AttendanceStatus[]).forEach((code) => {
  STATUS_BY_INPUT.set(code.toLowerCase(), code);
  STATUS_BY_INPUT.set(ATTENDANCE_STATUS_LABELS[code].toLowerCase().replace(/\s+/g, ""), code);
});
function parseStatus(raw: string | undefined): AttendanceStatus | null {
  const key = raw?.trim().toLowerCase().replace(/\s+/g, "");
  if (!key) return null;
  return STATUS_BY_INPUT.get(key) ?? null;
}

interface ValidRow {
  row: number;
  employeeId: string;
  uid: string;
  name: string;
  department: string;
  date: Date;
  docSuffix: string;
  status: AttendanceStatus;
  checkIn?: string;
  checkOut?: string;
  remarks?: string;
}

// Bulk-backfills attendance history predating this system (or any other gap)
// directly as real attendanceRecords docs - the exact same one-tier cascade
// every other attendance route in this app already enforces: HOD -> own
// department's Faculty, a unit head (College Office/Exam Cell/Library/T&P)
// -> their own unit's COLLEGE_STAFF (linked by the department field, see
// collegeStaffUnits.ts), PRINCIPAL/VICE_PRINCIPAL -> anyone college-wide.
// Rows are matched to an account by Employee ID, validated, then written -
// never overwriting an existing record (see the skip check below), so this
// can only ever fill a genuine gap, not silently replace real data.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", ...COLLEGE_STAFF_UNIT_HEAD_ROLES);
    const body = (await readJsonBody(request)) as { records: ImportRow[] };

    if (!body.records || !Array.isArray(body.records) || body.records.length === 0) {
      return NextResponse.json({ error: "The file has no records to import." }, { status: 400 });
    }
    if (body.records.length > 500) {
      return NextResponse.json({ error: "A file can have at most 500 records. Split the file and import each part." }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeId = session.collegeId;
    const collegeRef = db.collection("colleges").doc(collegeId);

    // Resolve which roles + (for HOD/unit heads) which department/unit this
    // importer may write into.
    let allowedRoles: UserRole[];
    let departmentFilter: ((dept: string) => boolean) | null = null;

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, collegeId, session.uid);
      // ownDepartmentNames, not just the first (scope.departmentName) - an
      // HOD can head more than one top-level department at once.
      const deptNames = new Set([...scope.ownDepartmentNames, ...scope.childDepartmentNames].filter(Boolean));
      allowedRoles = ["PANEL_MEMBER"];
      departmentFilter = (dept) => deptNames.has(dept);
    } else if (isCollegeStaffUnitHead(session.role)) {
      const unitLabel = unitLabelForHeadRole(session.role)!;
      allowedRoles = ["COLLEGE_STAFF"];
      departmentFilter = (dept) => dept === unitLabel;
    } else {
      // PRINCIPAL / VICE_PRINCIPAL - whole college, every attendance-capable role.
      allowedRoles = ["PANEL_MEMBER", "HOD", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES];
    }

    // Resolve every in-scope account by Employee ID, once. An HOD may also
    // import their own record (their own uid specifically, not just any HOD
    // - never a sub-HOD's) regardless of the Faculty-only role/department
    // filter above, since it's an exact, unambiguous match rather than a
    // scope expansion.
    const usersSnap = await collegeRef.collection("users").get();
    const byEmployeeId = new Map<string, { uid: string; name: string; department: string }>();
    for (const doc of usersSnap.docs) {
      const u = doc.data() as { name?: string; department?: string; role?: UserRole; employeeId?: string };
      if (!u.employeeId?.trim() || !u.role) continue;
      const isHodSelf = session.role === "HOD" && doc.id === session.uid;
      if (!isHodSelf) {
        if (!allowedRoles.includes(u.role)) continue;
        if (departmentFilter && !departmentFilter(u.department ?? "")) continue;
      }
      byEmployeeId.set(u.employeeId.trim().toLowerCase(), { uid: doc.id, name: u.name ?? "", department: u.department ?? "" });
    }

    // India's own calendar day, not the server host's ambient timezone -
    // and a fixed IST-midnight instant regardless of which host timezone
    // runs this comparison, unlike a locally-constructed Date.
    const todayStart = istMidnightUTC(new Date());

    const failed: { row: number; employeeId: string; error: string }[] = [];
    const validRows: ValidRow[] = [];

    for (let i = 0; i < body.records.length; i++) {
      const r = body.records[i];
      const rowNum = i + 2; // 1-indexed + header row
      const employeeId = r.employeeId?.trim() ?? "";
      if (!employeeId) {
        failed.push({ row: rowNum, employeeId: "-", error: "Employee ID is required" });
        continue;
      }

      const match = byEmployeeId.get(employeeId.toLowerCase());
      if (!match) {
        failed.push({ row: rowNum, employeeId, error: "No matching staff account found in your scope for this Employee ID" });
        continue;
      }

      const dateStr = r.date?.trim() ?? "";
      if (!DATE_RE.test(dateStr)) {
        failed.push({ row: rowNum, employeeId, error: `Date must be YYYY-MM-DD, got "${r.date ?? ""}"` });
        continue;
      }
      const [y, m, d] = dateStr.split("-").map(Number);
      // Overflow check only (e.g. rejects Feb 30) - a plain local Date is
      // fine here since we only inspect whether the components round-trip,
      // not which calendar day it represents.
      const overflowCheck = new Date(y, m - 1, d);
      if (Number.isNaN(overflowCheck.getTime()) || overflowCheck.getMonth() !== m - 1) {
        failed.push({ row: rowNum, employeeId, error: `"${dateStr}" is not a valid date` });
        continue;
      }
      const date = istDateFromParts(y, m, d);
      if (date >= todayStart) {
        failed.push({ row: rowNum, employeeId, error: "Date must be in the past - today or future dates aren't allowed via import" });
        continue;
      }

      const status = parseStatus(r.status);
      if (!status) {
        failed.push({ row: rowNum, employeeId, error: `Status "${r.status ?? ""}" isn't recognized (use Present, Absent, Half Day, On Leave, On Duty, or Holiday)` });
        continue;
      }

      const checkIn = r.checkIn?.trim() || undefined;
      const checkOut = r.checkOut?.trim() || undefined;
      if (checkIn && !TIME_RE.test(checkIn)) {
        failed.push({ row: rowNum, employeeId, error: `Check In must be HH:MM, got "${checkIn}"` });
        continue;
      }
      if (checkOut && !TIME_RE.test(checkOut)) {
        failed.push({ row: rowNum, employeeId, error: `Check Out must be HH:MM, got "${checkOut}"` });
        continue;
      }
      if (checkIn && checkOut && checkOut <= checkIn) {
        failed.push({ row: rowNum, employeeId, error: "Check Out must be after Check In" });
        continue;
      }

      validRows.push({
        row: rowNum, employeeId, uid: match.uid, name: match.name, department: match.department,
        date, docSuffix: dateStr, status, checkIn, checkOut, remarks: r.remarks?.trim() || undefined,
      });
    }

    // Never overwrite an existing record - check every valid row's doc id in
    // parallel, then only queue the ones with no existing document.
    const existingSnaps = await Promise.all(
      validRows.map((vr) => collegeRef.collection("attendanceRecords").doc(`${vr.uid}_${vr.docSuffix}`).get())
    );

    const skipped: { row: number; employeeId: string; date: string; reason: string }[] = [];
    const batch = new ChunkedBatch(db);
    const now = new Date();
    let created = 0;
    // Every row that's actually written AND has a late checkIn - the same
    // "3 late check-ins -> 0.5 CL" rule the live check-in route enforces
    // (see lib/leave/lateAttendancePenalty.ts) must apply here too, or a
    // late arrival that only ever gets entered via a historical import
    // silently never counts toward the penalty the way the exact same
    // arrival would have if checked in live that day.
    const lateRows: ValidRow[] = [];
    // The college's Late cut-off (Attendance Timings), stored on each imported check-in; a Functional Unit member's
    // is the unit's (one lookup per person in the file).
    const collegeCutoff = await collegeLateAfter(db, collegeId);
    // Once per person and weekday: an office-unit shift timetable changes the cut-off by day.
    const cutoffKey = (vr: ValidRow) => `${vr.uid}|${weekdayKey(vr.docSuffix)}`;
    const toJudge = new Map(validRows.filter((vr, i) => vr.checkIn && !existingSnaps[i].exists).map((vr) => [cutoffKey(vr), vr]));
    const cutoffOf = new Map<string, string>();
    await mapLimit([...toJudge], 10, async ([key, vr]) => { cutoffOf.set(key, await personLateAfter(db, collegeId, vr.uid, vr.docSuffix)); });

    // A row that would be late is judged again against that day's approved permissions.
    const permitted = new Map<number, string>();
    await mapLimit(validRows.map((vr, i) => ({ vr, i })), 10, async ({ vr, i }) => {
      const base = cutoffOf.get(cutoffKey(vr)) ?? collegeCutoff;
      if (!existingSnaps[i].exists && isLateCheckIn(vr.checkIn, null, base)) permitted.set(i, await lateAfterOn(db, collegeId, vr.uid, vr.docSuffix, base));
    });

    // A class-work-suspended day: nobody is Late (listed or not); a listed person keeps their MUST / MAY.
    const suspendedDays = await loadSuspendedDays(db, collegeId);

    validRows.forEach((vr, i) => {
      const suspendedDay = suspendedDays.find((d) => d.date === vr.docSuffix);
      const listed = suspendedDay?.people?.[vr.uid];
      const lateAfter = suspendedDay ? SUSPENDED_LATE_AFTER : permitted.get(i) ?? cutoffOf.get(cutoffKey(vr)) ?? collegeCutoff;
      if (existingSnaps[i].exists) {
        skipped.push({ row: vr.row, employeeId: vr.employeeId, date: vr.docSuffix, reason: "Already has an attendance record for this date" });
        return;
      }
      batch.set(collegeRef.collection("attendanceRecords").doc(`${vr.uid}_${vr.docSuffix}`), {
        collegeId, facultyId: vr.uid, facultyName: vr.name, department: vr.department,
        date: vr.date, dateKey: vr.docSuffix, status: vr.status,
        ...(vr.checkIn ? { checkIn: vr.checkIn, lateAfter } : {}),
        ...(vr.checkOut ? { checkOut: vr.checkOut } : {}),
        ...(listed ? { suspendedDay: listed } : {}),
        source: "IMPORTED", markedBy: session.uid,
        remarks: vr.remarks ?? "Imported historical record",
        createdAt: now, updatedAt: now,
      });
      created++;
      if (isLateCheckIn(vr.checkIn, null, lateAfter)) lateRows.push(vr);
    });

    if (created > 0) {
      await batch.commit();
      let importerName = "Unknown";
      try {
        const s = await collegeRef.collection("users").doc(session.uid).get();
        importerName = (s.data() as { name?: string } | undefined)?.name ?? importerName;
      } catch { /* best-effort */ }
      await collegeRef.collection("auditLogs").add({
        collegeId, action: "ATTENDANCE_IMPORTED", performedBy: session.uid, performedByName: importerName,
        details: { created, skipped: skipped.length, failed: failed.length },
        timestamp: now,
      });
    }

    // Applied one at a time, in date order, per employee - recordLateCheckIn
    // increments a running per-(uid, year) counter and only deducts on every
    // 3rd late check-in, so it has to see each employee's own late arrivals
    // in the same chronological order they'd have accumulated in live, or
    // an out-of-order file could trip the deduction on the wrong date (or
    // even the wrong count, if rows for the same employee straddle two
    // different years). Sequential, not Promise.all - each call needs to
    // read back the previous one's updated counter for the same employee.
    lateRows.sort((a, b) => a.uid === b.uid ? a.date.getTime() - b.date.getTime() : a.uid.localeCompare(b.uid));
    for (const vr of lateRows) {
      try {
        await recordLateCheckIn(db, collegeId, vr.uid, vr.name, vr.department, vr.date);
      } catch (err) {
        const badBody = badBodyResponse(err);
        if (badBody) return badBody;
        // Never fails the import over a penalty-bookkeeping error - the
        // attendance records themselves are already committed either way.
        console.error("[college/attendance/import] late-penalty recording failed", err);
      }
    }

    return NextResponse.json({ created, skipped, failed }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/import POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
