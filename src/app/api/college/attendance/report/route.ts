export const dynamic = "force-dynamic";

import { SUSPENDED_MODE_LABELS, suspendedReasonText } from "@/lib/attendance/suspendedDay";
import { suspendedDayOn } from "@/lib/attendance/suspendedDayServer";
import { NOT_CHECKED_IN_REMARK } from "@/lib/attendance/pendingDay";
import { checkInHowOf, type CheckInHow } from "@/lib/attendance/checkInHow";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { findUsersByRoles } from "@/lib/roles/findUsersByRoles";
import { seatsCol } from "@/lib/roles/seats";
import { closeMissedCheckouts, toAttendanceDate } from "@/lib/attendance/closeMissedCheckouts";
import { isSunday } from "@/lib/attendance/attendanceWindow";
import { unitLabelForHeadRole, isCollegeStaffUnitHead, COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { earliestRegistration, phoneRegistrations } from "@/lib/attendance/phoneRegistrations";
import { istMidnightUTC, parseISTDateParam, istDateKey } from "@/lib/attendance/istTime";
import { attendanceDateKeysReady } from "@/lib/attendance/dateKeys";
import { holidayAppliesToFaculty } from "@/lib/college/holidayScope";
import { getHolidaysOnDate, type DeclaredHolidayDoc } from "@/lib/leave/holidaysCount";
import { attachLeaveTypesToDateRoster } from "@/lib/attendance/rosterLeaveType";
import { getInChunks } from "@/lib/firestore/inQuery";
import { unavailableFacultyUidsOrNone } from "@/lib/auth/readOnlyFacultyLookup";
import type { AttendanceRecord } from "@/types";
import { extraDayRemark } from "@/lib/attendance/holidayWork";
import { withOverrideNote } from "@/lib/checkOutBlockers/rules";
import { officeGroupSet } from "@/lib/faculty/officeOnly";

interface RosterEntry {
  uid: string;
  name: string;
  department: string;
  // Every department this HOD heads (HOD entries only - see
  // FMSUser.departments / src/lib/departments/scope.ts). Lets the frontend's
  // per-department view keep a dual-department HOD visible under each of
  // their departments instead of only the primary one.
  departments?: string[];
  role: "PANEL_MEMBER" | "HOD" | "COLLEGE_STAFF";
  // Course id(s) (Course.id in the `courses` collection) this faculty has an
  // explicit teaching assignment under, derived from teachingAssignments and
  // matched by courseId — teachingAssignments also carries a free-text
  // courseName, but that's a denormalized copy that isn't guaranteed to match
  // the course's actual current name (seen in real data: an assignment's
  // courseName of "BACHELOR OF TECHNOLOGY" for a course whose actual name is
  // "Bachelors of Technology" — courseId is the reliable foreign key). Only
  // populated for college-wide (non-HOD) callers, since only the Principal's
  // report filters by it. Empty when the faculty has no course-linked
  // teaching assignment on record — the Principal's report treats that as
  // "not yet disambiguated" rather than "belongs to no course".
  courseIds?: string[];
  // AttendanceStatus, or a synthetic value for "no record exists yet for the
  // day": "NOT_REGISTERED" (never registered their face at all - takes
  // priority) or "NOT_MARKED" (registered, hasn't checked in *today* yet -
  // still in progress, not judged). A past day with no record derives to
  // ABSENT (or HOLIDAY on a Sunday) once it's on/after that person's
  // face-registration date - before that date, or before today's window
  // closes, it stays NOT_MARKED/NOT_REGISTERED. Approved leave and the
  // office Holidays calendar still aren't cross-referenced here.
  status: string;
  checkIn: string | null;
  checkOut: string | null;
  checkInVerified: boolean;
  checkOutVerified: boolean;
  /** How the self check-in was proved (face scan / phone unlock), the phone's name, and whether it was made with
   *  a face / phone registered in the last few days ("New device" on the report - a swap stands out). */
  checkInHow?: CheckInHow | null;
  // HOD-granted exception for this specific day (see AttendanceRecord's own
  // doc-comment) - "Late" everywhere in the app derives from checkIn AND
  // this together (see lib/attendance/lateStatus.ts's isLateCheckIn).
  permittedCheckInTime: string | null;
  lateAfter?: string | null;
  /** Check In By of a standing Attendance Permission that covered the day. */
  permissionBy?: string | null;
  /** Office-Only Faculty (lib/faculty/officeOnly.ts) - badged on the college-wide report. */
  officeOnly?: boolean;
  /** Leave type (Casual Leave, Sick Leave, On Duty, ...) when on approved leave that day. */
  leaveTypeCode?: string | null;
  leaveTypeLabel?: string | null;
  registered: boolean;
  // The reason an HOD/Principal/VP wrote when manually marking/correcting
  // this record (see /api/college/attendance/manual), or the auto-generated
  // explanation when a day gets corrected/derived to Absent - so anyone
  // reviewing this roster (including Management, viewing the same data
  // elsewhere) can see why, not just what.
  remarks: string | null;
  // The reason the faculty member themselves gave at check-in time for
  // arriving late (see /api/college/attendance/check-in) - distinct from
  // `remarks` above, which is an approver's own note, not the requester's.
  // Only ever set alongside a Late checkIn (see isLateCheckIn).
  lateReason: string | null;
  /** A self check-out before the college's End Time: the reason and how the classes left were covered. */
  earlyOut?: EarlyOut | null;
}

type EarlyOut = { reason: string; closingTime: string | null; withPermission: boolean; adjusted: boolean };
function earlyOutOf(rec: AttendanceRecord): EarlyOut | null {
  const e = rec.earlyCheckOut;
  if (!e) return null;
  return { reason: e.reason ?? "", closingTime: e.closingTime ?? null, withPermission: !!e.permissionIds?.length || !!(e as { attendancePermissionId?: string }).attendancePermissionId, adjusted: !!e.adjustmentIds?.length };
}

async function applyCalendarOffAndUnmarkedStatus(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  collegeRef: FirebaseFirestore.DocumentReference,
  start: Date,
  end: Date,
  roster: RosterEntry[],
  uidToRegisteredAt: Map<string, Date | null>,
): Promise<void> {
  const sunday = isSunday(start);
  const [holidaysOnDate, wdSnap] = await Promise.all([
    getHolidaysOnDate(db, collegeId, start).catch(() => [] as DeclaredHolidayDoc[]),
    sunday
      ? collegeRef.collection("workingDays").where("date", ">=", start).where("date", "<", end).get().catch(() => null)
      : Promise.resolve(null),
  ]);
  const overriddenRoles = new Set<string>();
  for (const doc of wdSnap?.docs ?? []) {
    const roles = (doc.data() as { roles?: string[] }).roles ?? [];
    for (const r of roles) overriddenRoles.add(r);
  }
  const todayStart = istMidnightUTC(new Date());
  const suspended = await suspendedDayOn(db, collegeId, istDateKey(start));

  for (const entry of roster) {
    if (entry.status !== "NOT_MARKED") continue;
    const listed = suspended?.people?.[entry.uid];
    if (listed === "MAY") {
      entry.status = "HOLIDAY";
      entry.remarks = `${suspendedReasonText(suspended!.reason)} (${SUSPENDED_MODE_LABELS.MAY})`;
      continue;
    }
    const hol = holidaysOnDate.find((h) => holidayAppliesToFaculty(h, entry.department));
    const sundayOff = sunday && !overriddenRoles.has(entry.role);
    // "Must Come": required even on a holiday or Sunday.
    if (!listed && (hol || sundayOff)) {
      entry.status = hol ? "HOLIDAY" : "WEEKEND";
      entry.remarks = hol ? (hol.name || "Holiday") : "Sunday";
      continue;
    }
    if (!entry.registered) {
      entry.status = "NOT_REGISTERED";
      continue;
    }
    const registeredAt = uidToRegisteredAt.get(entry.uid) ?? null;
    const regStart = registeredAt ? istMidnightUTC(registeredAt) : null;
    if (start < todayStart && regStart && start >= regStart) {
      // Never Absent by itself: waiting for a reason or leave (lib/attendance/pendingDay.ts).
      entry.status = "NOT_CHECKED_IN";
      entry.remarks = NOT_CHECKED_IN_REMARK;
    }
  }
}

// Daily oversight roster: every PANEL_MEMBER in scope (HOD: own department +
// sub-departments; Principal/VP/Super Admin: whole college), cross-referenced
// against that day's attendanceRecords so faculty who haven't checked in yet
// show up as "NOT_MARKED" instead of silently disappearing.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", ...COLLEGE_STAFF_UNIT_HEAD_ROLES);
    const { searchParams } = new URL(request.url);
    const { start, end, docSuffix } = parseISTDateParam(searchParams.get("date"));

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    // A unit head (College Office / Exam Cell / Library / T&P / ...): a
    // separate, simpler roster - their own COLLEGE_STAFF (linked by the
    // `department` field matching the unit's label, see
    // collegeStaffUnits.ts), no department-tree scoping and no course
    // grouping (neither concept applies to these units) - handled entirely
    // here and returned early rather than folded into the PANEL_MEMBER/HOD
    // logic below.
    // The College Office may also read the whole college's faculty report (?scope=college) - the same roster as
    // the Principal's, read-only (marking / permissions stay with the Principal / HOD routes).
    // ?scope=staff = every supporting staff member of the college (all units), same roster rules as a unit's.
    const officeCollegeView = session.role === "COLLEGE_OFFICE" && searchParams.get("scope") === "college";
    // The Principal / Vice Principal / Super Admin read the same all-units staff roster, read-only; an HOD reads
    // their own department's (and its sub-departments') supporting staff - nobody else's.
    const staffViewer = ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD"].includes(session.role) && searchParams.get("scope") === "staff";
    const officeAllStaff = (session.role === "COLLEGE_OFFICE" && searchParams.get("scope") === "staff") || staffViewer;
    // ?scope=library = the Library screens. A College Admin working as the Library reads as the Principal, so the
    // page has to ask for the unit; it only ever narrows the list.
    const libraryViewer = ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"].includes(session.role) && searchParams.get("scope") === "library";
    if ((isCollegeStaffUnitHead(session.role) && !officeCollegeView) || staffViewer || libraryViewer) {
      const unitLabel = unitLabelForHeadRole(libraryViewer ? "LIBRARY" : session.role) ?? "";
      let staffQuery: FirebaseFirestore.Query = collegeRef.collection("users").where("role", "==", "COLLEGE_STAFF");
      if (session.role === "HOD") {
        const hodScope = await getHodDepartmentScope(db, session.collegeId, session.uid);
        const names = [...hodScope.ownDepartmentNames, ...hodScope.childDepartmentNames].filter(Boolean).slice(0, 30);
        if (names.length === 0) return NextResponse.json({ date: docSuffix, roster: [] });
        staffQuery = staffQuery.where("department", "in", names);
      } else if (!officeAllStaff) {
        staffQuery = staffQuery.where("department", "==", unitLabel);
      }
      const usersSnap = await staffQuery.get();

      const uidToRegisteredAt = new Map<string, Date | null>();
      const phones = await phoneRegistrations(db, session.collegeId);
      const roster: RosterEntry[] = usersSnap.docs.map((d) => {
        const u = d.data() as { name?: string; department?: string; faceEmbedding?: number[]; faceRegisteredAt?: FirebaseFirestore.Timestamp };
        uidToRegisteredAt.set(d.id, earliestRegistration(u.faceRegisteredAt?.toDate(), phones.get(d.id)));
        return {
          uid: d.id, name: u.name ?? "", department: u.department ?? "", role: "COLLEGE_STAFF" as const,
          status: "NOT_MARKED", checkIn: null, checkOut: null, checkInVerified: false, checkOutVerified: false,
          permittedCheckInTime: null,
          registered: (Array.isArray(u.faceEmbedding) && u.faceEmbedding.length > 0) || phones.has(d.id), remarks: null, lateReason: null,
        };
      });

      if (roster.length === 0) {
        return NextResponse.json({ date: docSuffix, roster: [] });
      }

      const rosterByUid = new Map(roster.map((r) => [r.uid, r]));
      // All staff: this date's records when date keys are stamped, else the whole collection (records of people
      // outside the roster are skipped below).
      const recordsSnap = !officeAllStaff
        ? await collegeRef.collection("attendanceRecords").where("department", "==", unitLabel).get()
        : (await attendanceDateKeysReady(collegeRef))
          ? await collegeRef.collection("attendanceRecords").where("dateKey", "==", docSuffix).get()
          : await collegeRef.collection("attendanceRecords").get();

      const pending: {
        ref: FirebaseFirestore.DocumentReference;
        resolvedDate: Date | null;
        status: string;
        checkIn: string | null;
        checkOut: string | null;
        remarks: string | null;
        holidayWork?: unknown;
      suspendedDay?: string;
        checkInVerified: boolean;
        checkOutVerified: boolean;
        checkInHow: CheckInHow | null;
        permittedCheckInTime: string | null;
        lateAfter?: string | null;
        permissionBy?: string | null;
        lateReason: string | null;
        earlyOut?: EarlyOut | null;
        entry: RosterEntry;
      }[] = [];

      const staffLeaveAppIdByUid = new Map<string, string>();
      for (const doc of recordsSnap.docs) {
        const rec = doc.data() as AttendanceRecord & { leaveApplicationId?: string };
        if (!rosterByUid.has(rec.facultyId)) continue;
        const d = toAttendanceDate(rec.date);
        if (!d || d < start || d >= end) continue;
        if (rec.leaveApplicationId) staffLeaveAppIdByUid.set(rec.facultyId, rec.leaveApplicationId);
        pending.push({
          ref: doc.ref, resolvedDate: d, status: rec.status,
          checkIn: rec.checkIn ?? null, checkOut: rec.checkOut ?? null, remarks: withOverrideNote(rec.remarks ?? extraDayRemark(rec), rec), holidayWork: rec.holidayWork, suspendedDay: rec.suspendedDay,
          checkInVerified: !!rec.checkInVerified, checkOutVerified: !!rec.checkOutVerified,
          checkInHow: checkInHowOf(rec),
          permittedCheckInTime: rec.permittedCheckInTime ?? null,
          lateAfter: (rec as { lateAfter?: string }).lateAfter ?? null,
        permissionBy: (rec as { attendancePermission?: { checkInBy?: string | null } }).attendancePermission?.checkInBy ?? null,
          lateReason: rec.lateReason ?? null,
          earlyOut: earlyOutOf(rec),
          entry: rosterByUid.get(rec.facultyId)!,
        });
      }

      await closeMissedCheckouts(db, pending);

      for (const p of pending) {
        p.entry.status = p.status;
        p.entry.checkIn = p.checkIn;
        p.entry.checkOut = p.checkOut;
        p.entry.checkInVerified = p.checkInVerified;
        p.entry.checkInHow = p.checkInHow;
        p.entry.checkOutVerified = p.checkOutVerified;
        p.entry.permittedCheckInTime = p.permittedCheckInTime;
        p.entry.lateAfter = p.lateAfter;
      p.entry.permissionBy = p.permissionBy ?? null;
        p.entry.remarks = p.remarks;
        p.entry.lateReason = p.lateReason;
        p.entry.earlyOut = p.earlyOut ?? null;
      }

      await applyCalendarOffAndUnmarkedStatus(db, session.collegeId, collegeRef, start, end, roster, uidToRegisteredAt);

      await attachLeaveTypesToDateRoster(db, session.collegeId, docSuffix, start, roster, staffLeaveAppIdByUid);
      roster.sort((a, b) => a.name.localeCompare(b.name));
      return NextResponse.json({ date: docSuffix, roster });
    }

    let usersQuery: FirebaseFirestore.Query = collegeRef.collection("users").where("role", "==", "PANEL_MEMBER");
    let scopeDepartments: string[] | null = null;
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      scopeDepartments = [...scope.ownDepartmentNames, ...scope.childDepartmentNames].slice(0, 30);
      if (scopeDepartments.length === 0) {
        return NextResponse.json({ date: docSuffix, roster: [] });
      }
      usersQuery = usersQuery.where("department", "in", scopeDepartments);
    }

    // Faculty's face-registration status lives on their facultyMembers doc
    // (see resolveOwnDocRef in the face-registration API) - fetched
    // unconditionally (scoped like everything else) since both HOD's and the
    // college-wide report need it now, not just the course-grouping below.
    let facultyMembersQuery: FirebaseFirestore.Query = collegeRef.collection("facultyMembers");
    if (scopeDepartments) facultyMembersQuery = facultyMembersQuery.where("department", "in", scopeDepartments);
    const facultyMembersSnap = await facultyMembersQuery.get();
    const uidToFacultyMemberId = new Map<string, string>();
    const uidToRegistered = new Map<string, boolean>();
    const uidToRegisteredAt = new Map<string, Date | null>();
    const officeOnlyUids = new Set<string>();
    // A phone (passkey) registration counts the same as a face: people who check in with their phone have no face on file.
    const phones = await phoneRegistrations(db, session.collegeId);
    for (const doc of facultyMembersSnap.docs) {
      const fm = doc.data() as { userUid?: string; faceEmbedding?: number[]; faceRegisteredAt?: FirebaseFirestore.Timestamp; officeOnly?: { reason?: string } };
      if (!fm.userUid) continue;
      if (fm.officeOnly?.reason) officeOnlyUids.add(fm.userUid);
      uidToFacultyMemberId.set(fm.userUid, doc.id);
      uidToRegistered.set(fm.userUid, (Array.isArray(fm.faceEmbedding) && fm.faceEmbedding.length > 0) || phones.has(fm.userUid));
      uidToRegisteredAt.set(fm.userUid, earliestRegistration(fm.faceRegisteredAt?.toDate(), phones.get(fm.userUid)));
    }

    const usersSnap = await usersQuery.get();
    const unavailable = await unavailableFacultyUidsOrNone(db, session.collegeId);
    const [hodDocs, hodSeatsSnap] = session.role !== "HOD"
      ? await Promise.all([
          findUsersByRoles(db, session.collegeId, ["HOD"], { exact: true }),
          seatsCol(db, session.collegeId).where("role", "==", "HOD").get(),
        ])
      : [[], null];

    const seatDeptNamesByUid = new Map<string, string[]>();
    if (hodSeatsSnap) {
      for (const d of hodSeatsSnap.docs) {
        const s = d.data() as { isActive?: boolean; holderUid?: string | null; departmentName?: string };
        if (s.isActive === false || !s.holderUid || !s.departmentName) continue;
        const list = seatDeptNamesByUid.get(s.holderUid) ?? [];
        if (!list.includes(s.departmentName)) list.push(s.departmentName);
        seatDeptNamesByUid.set(s.holderUid, list);
      }
    }

    const seenHodUids = new Set(hodDocs.map((d) => d.id));
    const missingSeatHolderSnaps = session.role !== "HOD"
      ? await Promise.all(
          Array.from(seatDeptNamesByUid.keys())
            .filter((uid) => !seenHodUids.has(uid))
            .map((uid) => collegeRef.collection("users").doc(uid).get())
        )
      : [];
    const allHodDocs = [
      ...hodDocs,
      ...missingSeatHolderSnaps.filter((d) => d.exists && (d.data() as { isActive?: boolean } | undefined)?.isActive !== false),
    ];
    const hodUids = new Set(allHodDocs.map((d) => d.id));

    // Office-Only Faculty (lib/faculty/officeOnly.ts) are the College Office's: not on the HOD's roster, badged elsewhere.
    // On the college-wide report (non-HOD caller), anyone currently holding an HOD seat appears in the HOD section
    // rather than being duplicated in Faculty; on an HOD's own department report they stay in the department roster.
    // Faculty - College / Admin are on the College Office's view only.
    const officeGroup = session.role === "COLLEGE_OFFICE" ? new Set<string>() : (await officeGroupSet(db, session.collegeId)).uids;
    const roster: RosterEntry[] = usersSnap.docs
      .filter((d) => !officeGroup.has(d.id) && !unavailable.has(d.id) && (session.role !== "HOD" || !officeOnlyUids.has(d.id)) && (session.role === "HOD" || !hodUids.has(d.id)))
      .map((d) => {
        const u = d.data() as { name?: string; department?: string };
        return {
          ...(officeOnlyUids.has(d.id) ? { officeOnly: true } : {}),
          uid: d.id, name: u.name ?? "", department: u.department ?? "", role: "PANEL_MEMBER" as const,
          status: "NOT_MARKED", checkIn: null, checkOut: null, checkInVerified: false, checkOutVerified: false,
          permittedCheckInTime: null,
          registered: uidToRegistered.get(d.id) ?? false, remarks: null, lateReason: null,
        };
      });

    // College-wide (Principal/VP/Super Admin) callers also need each
    // department's HOD in the roster — both legacy role="HOD" logins and
    // faculty sitting in an HOD role seat (seatRoles includes "HOD" /
    // active HOD roleSeats).
    if (session.role !== "HOD") {
      for (const d of allHodDocs) {
        if (unavailable.has(d.id)) continue;
        const u = d.data() as { name?: string; department?: string; departments?: string[]; faceEmbedding?: number[]; faceRegisteredAt?: FirebaseFirestore.Timestamp };
        const seatDepts = seatDeptNamesByUid.get(d.id) ?? [];
        const userDepts = u.departments && u.departments.length > 0 ? u.departments : [u.department].filter(Boolean) as string[];
        const departments = Array.from(new Set([...seatDepts, ...userDepts].map((n) => n.trim()).filter(Boolean)));
        roster.push({
          uid: d.id, name: u.name ?? "", department: u.department ?? departments[0] ?? "",
          departments,
          role: "HOD" as const,
          status: "NOT_MARKED", checkIn: null, checkOut: null, checkInVerified: false, checkOutVerified: false,
          permittedCheckInTime: null,
          registered: (uidToRegistered.get(d.id) ?? false) || (Array.isArray(u.faceEmbedding) && u.faceEmbedding.length > 0) || phones.has(d.id),
          remarks: null, lateReason: null,
        });
        uidToRegisteredAt.set(d.id, uidToRegisteredAt.get(d.id) ?? earliestRegistration(u.faceRegisteredAt?.toDate(), phones.get(d.id)));
      }
    }

    if (roster.length === 0) {
      return NextResponse.json({ date: docSuffix, roster: [] });
    }

    const rosterByUid = new Map(roster.map((r) => [r.uid, r]));
    // Fast path: read only this date's records via the `dateKey` field. Used only
    // once scripts/backfill-attendance-date-keys.mjs has stamped the older records
    // and left its marker doc; until then (or if the marker read fails) the
    // original whole-collection read below runs unchanged. Department scoping is
    // implicit - the roster is already scoped, and records of other people skip.
    let recordsSnap: FirebaseFirestore.QuerySnapshot;
    const dateKeysReady = await attendanceDateKeysReady(collegeRef);
    if (dateKeysReady) {
      recordsSnap = await collegeRef.collection("attendanceRecords").where("dateKey", "==", docSuffix).get();
    } else {
      let recordsQuery: FirebaseFirestore.Query = collegeRef.collection("attendanceRecords");
      if (scopeDepartments) recordsQuery = recordsQuery.where("department", "in", scopeDepartments);
      recordsSnap = await recordsQuery.get();
    }

    // Two passes: first collect this date's matching records (with a ref, so
    // closeMissedCheckouts can persist any correction), then apply the
    // (possibly corrected) status onto the roster - so a past date with a
    // missed checkout shows Absent here too, not a stale Present.
    const pending: {
      ref: FirebaseFirestore.DocumentReference;
      resolvedDate: Date | null;
      status: string;
      checkIn: string | null;
      checkOut: string | null;
      remarks: string | null;
      holidayWork?: unknown;
      suspendedDay?: string;
      checkInVerified: boolean;
      checkOutVerified: boolean;
      checkInHow: CheckInHow | null;
      permittedCheckInTime: string | null;
      lateAfter?: string | null;
      permissionBy?: string | null;
      lateReason: string | null;
      earlyOut?: EarlyOut | null;
      entry: RosterEntry;
    }[] = [];

    const leaveAppIdByUid = new Map<string, string>();
    for (const doc of recordsSnap.docs) {
      const rec = doc.data() as AttendanceRecord & { leaveApplicationId?: string };
      if (!rosterByUid.has(rec.facultyId)) continue;
      const d = toAttendanceDate(rec.date);
      if (!d || d < start || d >= end) continue;
      if (rec.leaveApplicationId) leaveAppIdByUid.set(rec.facultyId, rec.leaveApplicationId);
      pending.push({
        ref: doc.ref,
        resolvedDate: d,
        status: rec.status,
        checkIn: rec.checkIn ?? null,
        checkOut: rec.checkOut ?? null,
        remarks: withOverrideNote(rec.remarks ?? extraDayRemark(rec), rec),
        holidayWork: rec.holidayWork, suspendedDay: rec.suspendedDay,
        checkInVerified: !!rec.checkInVerified,
        checkOutVerified: !!rec.checkOutVerified,
        checkInHow: checkInHowOf(rec),
        permittedCheckInTime: rec.permittedCheckInTime ?? null,
        lateAfter: (rec as { lateAfter?: string }).lateAfter ?? null,
        permissionBy: (rec as { attendancePermission?: { checkInBy?: string | null } }).attendancePermission?.checkInBy ?? null,
        lateReason: rec.lateReason ?? null,
          earlyOut: earlyOutOf(rec),
        entry: rosterByUid.get(rec.facultyId)!,
      });
    }

    await closeMissedCheckouts(db, pending);

    for (const p of pending) {
      p.entry.status = p.status;
      p.entry.checkIn = p.checkIn;
      p.entry.checkOut = p.checkOut;
      p.entry.checkInVerified = p.checkInVerified;
        p.entry.checkInHow = p.checkInHow;
      p.entry.checkOutVerified = p.checkOutVerified;
      p.entry.permittedCheckInTime = p.permittedCheckInTime;
      p.entry.lateAfter = p.lateAfter;
      p.entry.permissionBy = p.permissionBy ?? null;
      p.entry.remarks = p.remarks;
      p.entry.lateReason = p.lateReason;
        p.entry.earlyOut = p.earlyOut ?? null;
    }

    // "No record yet" defaults to NOT_MARKED above - refine it:
    //   - Never registered at all -> NOT_REGISTERED (most actionable).
    //   - A past date, on/after their registration date -> ABSENT (or
    //     HOLIDAY if that date is a Sunday) - they could have checked in
    //     and didn't. Before registration, or today, stays NOT_MARKED.
    //   Working-day override on a Sunday flips it to ABSENT (same as check-in gate).
    await applyCalendarOffAndUnmarkedStatus(db, session.collegeId, collegeRef, start, end, roster, uidToRegisteredAt);

    // Course grouping is only used by the college-wide (Principal/VP/Super
    // Admin) report — skip the extra reads for HOD's department view.
    if (session.role !== "HOD") {
      const rosterFacultyIds = Array.from(
        new Set(roster.map((e) => uidToFacultyMemberId.get(e.uid)).filter((id): id is string => !!id)),
      );
      const teachingDocs = rosterFacultyIds.length === 0
        ? []
        : rosterFacultyIds.length <= 300
          ? await getInChunks(rosterFacultyIds, (chunk) =>
              collegeRef
                .collection("teachingAssignments")
                .where("facultyId", "in", chunk)
                .select("facultyId", "courseId", "isPast", "semesterStatus"),
            )
          : (await collegeRef
              .collection("teachingAssignments")
              .select("facultyId", "courseId", "isPast", "semesterStatus")
              .get()).docs;
      const facultyMemberIdToCourseIds = new Map<string, Set<string>>();
      for (const doc of teachingDocs) {
        const ta = doc.data() as { facultyId?: string; courseId?: string; isPast?: boolean; semesterStatus?: string };
        if (!ta.facultyId || !ta.courseId || ta.isPast || ta.semesterStatus === "ENDED") continue;
        if (!facultyMemberIdToCourseIds.has(ta.facultyId)) facultyMemberIdToCourseIds.set(ta.facultyId, new Set());
        facultyMemberIdToCourseIds.get(ta.facultyId)!.add(ta.courseId);
      }

      for (const entry of roster) {
        const facultyMemberId = uidToFacultyMemberId.get(entry.uid);
        const courseIds = facultyMemberId ? facultyMemberIdToCourseIds.get(facultyMemberId) : undefined;
        entry.courseIds = courseIds ? Array.from(courseIds).sort() : [];
      }
    }

    await attachLeaveTypesToDateRoster(db, session.collegeId, docSuffix, start, roster, leaveAppIdByUid);

    roster.sort((a, b) => a.name.localeCompare(b.name));
    // The department's arranged faculty order (Arrange Order on the HOD / Principal Staff Profiles page).
    const arrangedRoster = await arrangeFacultyRows(db, session.collegeId, roster, (r) => ({ department: r.department, facultyId: uidToFacultyMemberId.get(r.uid) }));
    return NextResponse.json({ date: docSuffix, roster: arrangedRoster });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/attendance/report GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
