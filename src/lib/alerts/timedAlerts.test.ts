import { beforeEach, describe, expect, it } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { invalidateSubstitutionCache } from "@/lib/leave/periodCoverage";
import { adjustmentAlerts, approverTierOf, checkOutDue, startsWithin, substituteAlerts, toMinutes } from "@/lib/alerts/timedAlerts";
import { timedAlertsForCollege } from "@/lib/alerts/timedAlertsServer";
import { istMidnightUTC } from "@/lib/attendance/istTime";

const TODAY = "2026-12-29";
const at = (hhmm: string) => new Date(`${TODAY}T${hhmm}:00+05:30`);
const m = (hhmm: string) => toMinutes(hhmm)!;

describe("timing rules", () => {
  it("a period is 'soon' from 5 minutes ago to 20 minutes ahead", () => {
    expect(startsWithin("10:40", m("10:30"), 20)).toBe(true);
    expect(startsWithin("10:51", m("10:30"), 20)).toBe(false);
    expect(startsWithin("10:26", m("10:30"), 20)).toBe(true);
    expect(startsWithin("10:20", m("10:30"), 20)).toBe(false);
    expect(startsWithin(undefined, m("10:30"), 20)).toBe(false);
  });

  it("the check-out reminder comes 15 to 60 minutes after the End Time; never without one", () => {
    expect(checkOutDue("16:30", m("16:40"))).toBe(false);
    expect(checkOutDue("16:30", m("16:45"))).toBe(true);
    expect(checkOutDue("16:30", m("17:29"))).toBe(true);
    expect(checkOutDue("16:30", m("17:30"))).toBe(false);
    expect(checkOutDue(null, m("17:00"))).toBe(false);
  });

  it("who decides a waiting leave", () => {
    expect(approverTierOf("PENDING_HOD", false)).toBe("HOD");
    expect(approverTierOf("PENDING_HOD", true)).toBe("UNIT_HEAD");
    expect(approverTierOf("PENDING_PRINCIPAL", false)).toBe("PRINCIPAL");
    expect(approverTierOf("PENDING_VICE_PRINCIPAL", false)).toBe("VICE_PRINCIPAL");
    expect(approverTierOf("PENDING_ACCEPTANCE", false)).toBeNull();
  });
});

describe("what is told", () => {
  const sub = { date: TODAY, timetableSlotId: "s1", periodNumber: 3, startTime: "10:40", sectionName: "II CSE-A", subjectName: "DBMS", substituteFacultyId: "F2", requesterName: "Asha" };

  it("a substitute period soon -> the substitute, once per period; a co-faculty period is not told", () => {
    const [a] = substituteAlerts([sub, { ...sub, coFaculty: true, timetableSlotId: "s2" }], TODAY, m("10:30"));
    expect(substituteAlerts([sub, { ...sub, coFaculty: true, timetableSlotId: "s2" }], TODAY, m("10:30"))).toHaveLength(1);
    expect(a).toMatchObject({ facultyId: "F2", type: "CLASS_STARTING_SOON", title: "Substitute Class at 10:40" });
    expect(a.message).toContain("for Asha");
    expect(a.dedupeKey).toBe(`timed_soon_F2_${TODAY}_s1_3`);
    expect(substituteAlerts([sub], "2026-12-30", m("10:30"))).toHaveLength(0);
  });

  it("an accepted adjustment -> the one taking it; a pending one near its period -> both and the HOD", () => {
    const leg = { slotId: "s1", periodNumber: 3, startTime: "10:50", sectionName: "II CSE-A", fromFacultyId: "F1", fromFacultyName: "Ravi", toFacultyId: "F2", toSubjectName: "OS", fromSubjectName: "DBMS" };
    const base = { id: "a1", kind: "ADJUST" as const, date: TODAY, requesterFacultyId: "F1", requesterName: "Ravi", counterpartFacultyId: "F2", counterpartName: "Sita", departmentNames: ["CSE"], legs: [leg] };
    const ok = adjustmentAlerts([{ ...base, status: "ACCEPTED" }], TODAY, m("10:35"));
    expect(ok.alerts.map((a) => [a.facultyId, a.type])).toEqual([["F2", "CLASS_STARTING_SOON"]]);
    const waiting = adjustmentAlerts([{ ...base, status: "PENDING" }], TODAY, m("10:10"));
    expect(waiting.alerts.map((a) => a.facultyId).sort()).toEqual(["F1", "F2"]);
    expect(waiting.hodNeeded[0].departments).toEqual(["CSE"]);
    expect(adjustmentAlerts([{ ...base, status: "PENDING" }], TODAY, m("09:30")).alerts).toHaveLength(0);
    expect(adjustmentAlerts([{ ...base, status: "DECLINED" }], TODAY, m("10:35")).alerts).toHaveLength(0);
  });
});

describe("one run of the job (in-memory Firestore)", () => {
  beforeEach(() => invalidateSubstitutionCache());
  const C = "colleges/c1";
  const seed = () => new FakeFirestore({
    [`${C}/facultyMembers/F1`]: { userUid: "u1", status: "ACTIVE" },
    [`${C}/facultyMembers/F2`]: { userUid: "u2", status: "ACTIVE" },
    [`${C}/departments/d1`]: { name: "CSE", hodUid: "hod1" },
    [`${C}/staffAdjustments/x1`]: {
      status: "ACTIVE", subjectUid: "u9", subjectName: "Asha",
      periodSubstitutions: [{ date: TODAY, day: "TUE", periodNumber: 3, timetableSlotId: "s1", sectionId: "sec", sectionName: "II CSE-A", subjectId: "j", subjectName: "DBMS", startTime: "10:40", substituteFacultyId: "F2", substituteFacultyName: "Sita", assignedBy: "MANAGER" }],
    },
    [`${C}/classAdjustments/a1`]: {
      kind: "ADJUST", date: TODAY, status: "PENDING", requesterFacultyId: "F1", requesterName: "Ravi", counterpartFacultyId: "F2", counterpartName: "Sita",
      departmentNames: ["CSE"], legs: [{ slotId: "s7", periodNumber: 4, startTime: "11:00", sectionName: "II CSE-A", fromFacultyId: "F1", fromFacultyName: "Ravi", toFacultyId: "F2", fromSubjectName: "DBMS" }],
    },
    [`${C}/leaveRequests/l1`]: { uid: "u1", employeeName: "Ravi", department: "CSE", status: "PENDING_HOD", fromDate: Timestamp.fromDate(new Date("2026-12-30T00:00:00+05:30")) },
    [`${C}/settings/attendanceTimings`]: { startTime: "09:00", endTime: "16:30", graceMinutes: 10 },
  });
  const notes = (db: FakeFirestore) => [...db.docs.entries()].filter(([p]) => p.startsWith(`${C}/notifications/`)).map(([, d]) => `${d.toUid}:${d.type}`).sort();

  it("10:30: the substitute is told of the 10:40 class; the 11:00 adjustment not accepted -> both + the HOD; a second run tells nobody again", async () => {
    const db = seed();
    const r = await timedAlertsForCollege(db as unknown as Firestore, "c1", at("10:30"));
    expect(notes(db)).toEqual([
      "hod1:ADJUSTMENT_NOT_ACCEPTED_SOON", "u1:ADJUSTMENT_NOT_ACCEPTED_SOON", "u2:ADJUSTMENT_NOT_ACCEPTED_SOON", "u2:CLASS_STARTING_SOON",
    ]);
    expect(r.sent).toBe(4);
    const again = await timedAlertsForCollege(db as unknown as Firestore, "c1", at("10:35"));
    expect(again.sent).toBe(0);
    expect(notes(db)).toHaveLength(4);
  });

  it("16:15: the HOD is told of a leave starting tomorrow still waiting; at night nothing runs", async () => {
    const db = seed();
    await timedAlertsForCollege(db as unknown as Firestore, "c1", at("16:15"));
    expect(notes(db)).toContain("hod1:LEAVE_PENDING_STARTS_TOMORROW");
    const night = seed();
    expect((await timedAlertsForCollege(night as unknown as Firestore, "c1", at("21:00"))).considered).toBe(0);
  });

  it("16:50 (End Time 16:30): checked in and not out -> reminded once; checked out or on leave -> not", async () => {
    const db = seed();
    // Check-in writes UTC midnight (the server's `new Date(y, m, d)`); other writers IST midnight - both are read.
    const day = Timestamp.fromDate(new Date(`${TODAY}T00:00:00Z`));
    const istDay = Timestamp.fromDate(istMidnightUTC(at("12:00")));
    db.docs.set(`${C}/attendanceRecords/u1_${TODAY}`, { date: day, status: "PRESENT", checkIn: "09:02" });
    db.docs.set(`${C}/attendanceRecords/u4_${TODAY}`, { date: istDay, status: "PRESENT", checkIn: "09:12" });
    db.docs.set(`${C}/attendanceRecords/u5_2026-12-28`, { date: Timestamp.fromDate(new Date("2026-12-28T00:00:00Z")), status: "PRESENT", checkIn: "09:00" });
    db.docs.set(`${C}/attendanceRecords/u2_${TODAY}`, { date: day, status: "PRESENT", checkIn: "09:05", checkOut: "16:31" });
    db.docs.set(`${C}/attendanceRecords/u3_${TODAY}`, { date: day, status: "ON_LEAVE" });
    await timedAlertsForCollege(db as unknown as Firestore, "c1", at("16:50"));
    expect(notes(db).filter((n) => n.endsWith("CHECK_OUT_REMINDER"))).toEqual(["u1:CHECK_OUT_REMINDER", "u4:CHECK_OUT_REMINDER"]);
    await timedAlertsForCollege(db as unknown as Firestore, "c1", at("17:05"));
    expect(notes(db).filter((n) => n.endsWith("CHECK_OUT_REMINDER"))).toHaveLength(2);
  });
});
