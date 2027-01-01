import { personDays } from "./suspendedDay";
import { loadSuspendedDays } from "./suspendedDayServer";
import { unavailableFacultyUidsOrNone } from "@/lib/auth/readOnlyFacultyLookup";
import { closeMissedCheckouts, toAttendanceDate } from "./closeMissedCheckouts";
import { getMonthRecords } from "@/lib/attendance/monthRecordsRead";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { holidayNamesByDepartment } from "@/lib/leave/holidaysCount";
import { fillMissingDays } from "./fillMissingDays";
import { resolveFaceRegisteredAt } from "./registration";
import { phoneRegistrations } from "./phoneRegistrations";
import { istMonthBounds } from "./istTime";
import { isLateCheckIn } from "./lateStatus";
import { unitLabelForHeadRole, COLLEGE_STAFF_UNIT_HEAD_ROLES, type UnitHeadRole } from "./collegeStaffUnits";
import { getWorkingDayWeightsForRole } from "./workingDays";
import { findUsersByRoles } from "@/lib/roles/findUsersByRoles";
import { seatsCol } from "@/lib/roles/seats";
import type { AttendanceRecord, MonthlySummaryRow, UserRole } from "@/types";
import { officeGroupSet } from "@/lib/faculty/officeOnly";

export interface ExportRosterMember {
  uid: string;
  name: string;
  department: string;
  role: "HOD" | "PANEL_MEMBER" | "PRINCIPAL" | "VICE_PRINCIPAL" | "COLLEGE_STAFF" | UnitHeadRole;
}

const ROLE_LABELS: Record<ExportRosterMember["role"], string> = {
  HOD: "HOD",
  PANEL_MEMBER: "Faculty",
  PRINCIPAL: "Principal",
  VICE_PRINCIPAL: "Vice Principal",
  COLLEGE_STAFF: "College Staff",
  COLLEGE_OFFICE: "College Office",
  EXAM_CELL: "Exam Cell",
  LIBRARY: "Library",
  T_AND_P: "T&P",
};

// Firestore `in` query cap.
const CHUNK_SIZE = 30;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// Every PANEL_MEMBER + HOD in the given department name(s) - the same
// role-then-department query shape as /api/college/attendance/report, just
// run for an explicit list of department names instead of a session-derived
// scope, so it works for an HOD's own department, or any department a
// Principal/VP/Management names explicitly.
export async function resolveDepartmentRoster(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  departmentNames: string[]
): Promise<ExportRosterMember[]> {
  const names = departmentNames.filter(Boolean).slice(0, CHUNK_SIZE);
  if (names.length === 0) return [];

  const collegeRef = db.collection("colleges").doc(collegeId);
  const nameSet = new Set(names);
  const [facultySnap, allHodDocs, hodSeatsSnap] = await Promise.all([
    collegeRef.collection("users").where("role", "==", "PANEL_MEMBER").where("department", "in", names).get(),
    findUsersByRoles(db, collegeId, ["HOD"], { exact: true }),
    seatsCol(db, collegeId).where("role", "==", "HOD").get(),
  ]);

  const seatDeptNamesByUid = new Map<string, string[]>();
  for (const d of hodSeatsSnap.docs) {
    const s = d.data() as { isActive?: boolean; holderUid?: string | null; departmentName?: string };
    if (s.isActive === false || !s.holderUid || !s.departmentName) continue;
    const list = seatDeptNamesByUid.get(s.holderUid) ?? [];
    if (!list.includes(s.departmentName)) list.push(s.departmentName);
    seatDeptNamesByUid.set(s.holderUid, list);
  }

  const seenHodUids = new Set(allHodDocs.map((d) => d.id));
  const missingSeatHolders = await Promise.all(
    Array.from(seatDeptNamesByUid.keys())
      .filter((uid) => !seenHodUids.has(uid))
      .map((uid) => collegeRef.collection("users").doc(uid).get())
  );
  const combinedHodDocs = [
    ...allHodDocs,
    ...missingSeatHolders.filter((d) => d.exists && (d.data() as { isActive?: boolean } | undefined)?.isActive !== false),
  ];

  const matchingHodDocs = combinedHodDocs.filter((d) => {
    const u = d.data() as { department?: string; departments?: string[] };
    const seatDepts = seatDeptNamesByUid.get(d.id) ?? [];
    const userDepts = u.departments && u.departments.length > 0 ? u.departments : [u.department ?? ""];
    return [...seatDepts, ...userDepts].some((n) => nameSet.has(n.trim()));
  });
  const matchingHodUids = new Set(matchingHodDocs.map((d) => d.id));

  const unavailable = await unavailableFacultyUidsOrNone(db, collegeId);
  const officeGroup = (await officeGroupSet(db, collegeId)).uids; // College / Admin faculty: the College Office's alone
  const roster: ExportRosterMember[] = [];
  for (const d of facultySnap.docs) {
    if (matchingHodUids.has(d.id) || unavailable.has(d.id) || officeGroup.has(d.id)) continue;
    const u = d.data() as { name?: string; department?: string };
    roster.push({ uid: d.id, name: u.name ?? "", department: u.department ?? "", role: "PANEL_MEMBER" });
  }
  for (const d of matchingHodDocs) {
    if (unavailable.has(d.id)) continue;
    const u = d.data() as { name?: string; department?: string; departments?: string[] };
    const seatDepts = seatDeptNamesByUid.get(d.id) ?? [];
    const matchedDept = [...seatDepts, ...(u.departments ?? []), u.department ?? ""].find((n) => nameSet.has(n.trim())) ?? u.department ?? "";
    roster.push({ uid: d.id, name: u.name ?? "", department: matchedDept, role: "HOD" });
  }
  return roster;
}

// A unit head's own roster for the CSV export - the head (role only, no
// department filter, singleton per college) plus every COLLEGE_STAFF member
// whose `department` matches this unit's label (same department-string link
// every other unit-head route uses, see collegeStaffUnits.ts).
export async function resolveCollegeStaffUnitRoster(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  headRole: UnitHeadRole
): Promise<ExportRosterMember[]> {
  const unitLabel = unitLabelForHeadRole(headRole);
  if (!unitLabel) return [];

  const collegeRef = db.collection("colleges").doc(collegeId);
  const [headSnap, staffSnap] = await Promise.all([
    collegeRef.collection("users").where("role", "==", headRole).get(),
    collegeRef.collection("users").where("role", "==", "COLLEGE_STAFF").where("department", "==", unitLabel).get(),
  ]);

  const roster: ExportRosterMember[] = [];
  for (const d of headSnap.docs) {
    const u = d.data() as { name?: string };
    roster.push({ uid: d.id, name: u.name ?? "", department: unitLabel, role: headRole });
  }
  for (const d of staffSnap.docs) {
    const u = d.data() as { name?: string; department?: string };
    roster.push({ uid: d.id, name: u.name ?? "", department: u.department ?? unitLabel, role: "COLLEGE_STAFF" });
  }
  return roster;
}

/** Every supporting staff member (COLLEGE_STAFF) of the college, whatever unit - the College Office's staff export. */
export async function resolveAllCollegeStaffRoster(db: FirebaseFirestore.Firestore, collegeId: string): Promise<ExportRosterMember[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("users").where("role", "==", "COLLEGE_STAFF").get();
  return snap.docs.map((d) => {
    const u = d.data() as { name?: string; department?: string };
    return { uid: d.id, name: u.name ?? "", department: u.department ?? "", role: "COLLEGE_STAFF" as const };
  });
}

// Every HOD, Faculty, Principal, Vice Principal, and unit head + staff in the
// college - the college-wide export roster. Principal/Vice Principal/unit
// heads have no `department` field on their own users/{uid} doc (they run
// the whole college, see FMSUser.department's doc comment), so their CSV
// rows are labelled by role instead of a department name.
export async function resolveCollegeRoster(
  db: FirebaseFirestore.Firestore,
  collegeId: string
): Promise<ExportRosterMember[]> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const usersSnap = await collegeRef
    .collection("users")
    .where("role", "in", ["PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES])
    .get();

  const officeGroup = (await officeGroupSet(db, collegeId)).uids;
  return usersSnap.docs.filter((d) => !officeGroup.has(d.id)).map((d) => {
    const u = d.data() as { name?: string; department?: string; departments?: string[]; role?: ExportRosterMember["role"]; seatRoles?: string[] };
    const role: ExportRosterMember["role"] = u.seatRoles?.includes("HOD") ? "HOD" : (u.role ?? "PANEL_MEMBER");
    const department = (role === "HOD" ? u.departments?.[0] || u.department : u.department) || ROLE_LABELS[role];
    return { uid: d.id, name: u.name ?? "", department, role };
  });
}

/** Every roster member's days of the month, after the same closeMissedCheckouts + fillMissingDays pipeline every
 *  single-person monthly view runs (real records win; synthesized Absent / Sunday Holiday days fill the rest up to
 *  yesterday). Shared by buildRosterMonthlySummary (tallies) and the Attendance Register (day by day). */
export async function loadRosterFilledDays(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  roster: ExportRosterMember[],
  year: number,
  month: number
): Promise<Map<string, (AttendanceRecord & { id: string })[]>> {
  const out = new Map<string, (AttendanceRecord & { id: string })[]>();
  if (roster.length === 0) return out;

  const collegeRef = db.collection("colleges").doc(collegeId);
  const { monthStart, monthEnd } = istMonthBounds(year, month);

  const memberByUid = new Map(roster.map((m) => [m.uid, m]));
  const recordsByUid = new Map<
    string,
    (AttendanceRecord & { id: string; ref: FirebaseFirestore.DocumentReference; resolvedDate: Date | null })[]
  >();
  for (const m of roster) recordsByUid.set(m.uid, []);

  const uids = roster.map((m) => m.uid);
  for (const group of chunk(uids, CHUNK_SIZE)) {
    const snap = await getMonthRecords(collegeRef.collection("attendanceRecords").where("facultyId", "in", group), monthStart, monthEnd);
    for (const doc of snap.docs) {
      const data = doc.data() as AttendanceRecord;
      if (!memberByUid.has(data.facultyId)) continue;
      const resolvedDate = toAttendanceDate(data.date);
      if (!resolvedDate || resolvedDate < monthStart || resolvedDate >= monthEnd) continue;
      recordsByUid.get(data.facultyId)!.push({ ...data, id: doc.id, ref: doc.ref, resolvedDate });
    }
  }

  // closeMissedCheckouts persists corrections across the whole roster in one
  // batch, same as every other attendance route.
  await closeMissedCheckouts(db, Array.from(recordsByUid.values()).flat());

  // The college's passkeys once for the whole roster (not one query per member).
  const phones = await phoneRegistrations(db, collegeId);
  const registeredAtByUid = new Map(
    await Promise.all(
      roster.map(async (m) => [m.uid, await resolveFaceRegisteredAt(db, collegeId, m.uid, m.role, phones)] as const)
    )
  );

  // Working Day overrides (see academics/holidays/page.tsx), fetched
  // once per DISTINCT role in the roster rather than once per member - a
  // college-wide export can have hundreds of members but only a handful of
  // distinct roles, so this keeps the query count small.
  const holidaysFor = await holidayNamesByDepartment(db, collegeId, monthStart, monthEnd);
  const distinctRoles = Array.from(new Set(roster.map((m) => m.role)));
  const workingDayDatesByRole = new Map(
    await Promise.all(
      distinctRoles.map(async (role) => {
        const weights = await getWorkingDayWeightsForRole(db, collegeId, monthStart, monthEnd, role as UserRole);
        return [role, new Set(weights.keys())] as const;
      })
    )
  );

  const suspendedDays = await loadSuspendedDays(db, collegeId);

  for (const member of roster) {
    const records = (recordsByUid.get(member.uid) ?? []).sort(
      (a, b) => (a.resolvedDate?.getTime() ?? 0) - (b.resolvedDate?.getTime() ?? 0)
    );
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- destructured only to omit ref/resolvedDate from the real records
    const realRecords = records.map(({ ref: _ref, resolvedDate: _resolvedDate, ...rec }) => rec);
    out.set(member.uid, fillMissingDays(realRecords, monthStart, monthEnd, registeredAtByUid.get(member.uid) ?? null, {
      collegeId,
      facultyId: member.uid,
      facultyName: member.name,
      department: member.department,
    }, new Date(), workingDayDatesByRole.get(member.role), holidaysFor(member.department), personDays(suspendedDays, member.uid)));
  }
  return out;
}

// Builds a "one row per person" monthly summary for an entire roster (a
// department, unit, or a whole college) - each row tallies how many of that
// person's days this month landed in each status, rather than listing every
// day (a 2000-person college-wide export would otherwise be tens of
// thousands of CSV rows for one month - the per-day breakdown for a single
// person is already available from their own "My Attendance" export). Runs
// the same fillMissingDays pipeline every single-person monthly view uses,
// once per roster member, then tallies instead of flattening.
export async function buildRosterMonthlySummary(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  roster: ExportRosterMember[],
  year: number,
  month: number
): Promise<MonthlySummaryRow[]> {
  if (roster.length === 0) return [];
  const filledByUid = await loadRosterFilledDays(db, collegeId, roster, year, month);

  const rows: MonthlySummaryRow[] = [];
  for (const member of roster) {
    const filled = filledByUid.get(member.uid) ?? [];

    let present = 0, absent = 0, pending = 0, halfDay = 0, onLeave = 0, onDuty = 0, holiday = 0, lateArrivals = 0;
    for (const rec of filled) {
      switch (rec.status) {
        case "PRESENT":
          present++;
          if (isLateCheckIn(rec.checkIn, rec.permittedCheckInTime, rec.lateAfter)) lateArrivals++;
          break;
        case "ABSENT": absent++; break;
        case "NOT_CHECKED_IN": case "NOT_CHECKED_OUT": pending++; break;
        case "HALF_DAY": halfDay++; break;
        case "ON_LEAVE": onLeave++; break;
        case "ON_DUTY": onDuty++; break;
        case "HOLIDAY": case "WEEKEND": holiday++; break;
      }
    }

    rows.push({
      facultyId: member.uid,
      facultyName: member.name,
      role: ROLE_LABELS[member.role],
      department: member.department,
      totalDays: filled.length,
      present, absent, pending, halfDay, onLeave, onDuty, holiday, lateArrivals,
    });
  }

  rows.sort((a, b) => a.department.localeCompare(b.department) || a.facultyName.localeCompare(b.facultyName));
  // Each department's people in its arranged order (Arrange Order on the HOD / Principal Staff Profiles page); `facultyId` here is the login uid.
  return arrangeFacultyRows(db, collegeId, rows, (r) => ({ department: r.department, userUid: r.facultyId }));
}
