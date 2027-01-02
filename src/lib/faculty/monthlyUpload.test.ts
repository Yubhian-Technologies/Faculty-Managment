import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { monthlyRoster, rangeView, runMonthlyUpload } from "@/lib/faculty/monthlyUpload";
import { staffSummary } from "@/lib/faculty/staffSummary";
import { monthlySheetRows, parseDayMark, readMonthlySheet } from "@/lib/faculty/monthlyUploadSheet";
import type { Firestore } from "firebase-admin/firestore";

const C = "colleges/c1";
const actor = { uid: "office1", name: "Office" };
const MONTH = "2026-11";

function seed(extra: Record<string, Record<string, unknown>> = {}) {
  return new FakeFirestore({
    [C]: { name: "VWU" },
    [`${C}/facultyMembers/f1`]: { employeeId: "E1", userUid: "u1", legalName: "ASHA", department: "CSE", employeeCategory: "CONTRACT", status: "ACTIVE" },
    [`${C}/facultyMembers/f2`]: { employeeId: "E2", userUid: "u2", legalName: "RAVI", department: "CSE", employeeCategory: "REGULAR", status: "ACTIVE" },
    [`${C}/users/u1`]: { role: "PANEL_MEMBER", name: "ASHA" },
    [`${C}/users/u2`]: { role: "PANEL_MEMBER", name: "RAVI" },
    [`${C}/employeeLeaveProfiles/u1`]: { uid: "u1", department: "CSE" },
    [`${C}/leaveBalances/u1_CL_2026`]: { uid: "u1", leaveTypeCode: "CL", year: 2026, entitled: 2, used: 0, pending: 0 },
    ...extra,
  });
}
const run = (db: FakeFirestore, days: Record<string, string>, apply = true, employeeId = "E1") =>
  runMonthlyUpload({ db: db as unknown as Firestore, collegeId: "c1", month: MONTH, rows: [{ row: 2, employeeId, days }], apply, actor, today: "2026-12-24" });

const record = async (db: FakeFirestore, date: string) => (await db.collection(`${C}/attendanceRecords`).doc(`u1_${date}`).get()).data();
const requests = async (db: FakeFirestore) => (await db.collection(`${C}/leaveRequests`).get()).docs.map((d) => d.data()) as { status: string; totalDays: number; lopDays: number }[];
const clUsed = async (db: FakeFirestore) => (await db.collection(`${C}/leaveBalances`).doc("u1_CL_2026").get()).data()?.used;

describe("monthly sheet", () => {
  it("reads the codes", () => {
    expect(parseDayMark("")).toEqual({ kind: "PRESENT" });
    expect(parseDayMark("cl/2")).toEqual({ kind: "LEAVE", code: "CL", half: true });
    expect(parseDayMark("H")).toBe("OFF");
    expect(parseDayMark("scl")).toEqual({ kind: "LEAVE", code: "SCL", half: false });
    expect(parseDayMark("LEAVE")).toBeNull();
  });
  it("reads back its own sheet, and refuses another month's", () => {
    const rows = monthlySheetRows(MONTH, [{ employeeId: "E1", name: "ASHA", department: "CSE", staffType: "Faculty", groupLabel: "Faculty - College", offDates: ["2026-11-01"] }]);
    const [first] = readMonthlySheet(MONTH, rows);
    expect(first).toMatchObject({ employeeId: "E1", row: 2 });
    expect(first.days["2026-11-01"]).toBe("H");
    expect(() => readMonthlySheet("2026-10", rows)).toThrow(/not in the selected month/);
  });
});

describe("runMonthlyUpload", () => {
  it("previews without writing", async () => {
    const db = seed();
    const res = await run(db, { "2026-11-02": "CL", "2026-11-03": "CL", "2026-11-04": "CL", "2026-11-05": "A" }, false);
    expect(res.people[0]).toMatchObject({ leave: { CL: 3 }, absent: 1, lopDays: 1 });
    expect(await record(db, "2026-11-02")).toBeUndefined();
    expect(await requests(db)).toHaveLength(0);
  });

  it("records attendance, leave, balance and loss of pay", async () => {
    const db = seed();
    await run(db, { "2026-11-02": "CL", "2026-11-03": "CL", "2026-11-04": "CL", "2026-11-05": "A" });
    expect(await record(db, "2026-11-02")).toMatchObject({ status: "ON_LEAVE", officeUpload: MONTH });
    expect(await record(db, "2026-11-05")).toMatchObject({ status: "ABSENT" });
    expect(await record(db, "2026-11-06")).toMatchObject({ status: "PRESENT" });
    expect(await record(db, "2026-11-01")).toBeUndefined(); // a Sunday
    expect(await requests(db)).toMatchObject([{ status: "APPROVED", totalDays: 3, lopDays: 1 }]);
    expect(await clUsed(db)).toBe(2);
  });

  it("replaces the month when uploaded again, without counting leave twice", async () => {
    const db = seed();
    await run(db, { "2026-11-02": "CL", "2026-11-03": "CL" });
    await run(db, { "2026-11-02": "CL", "2026-11-03": "CL" });
    expect(await requests(db)).toHaveLength(1);
    expect(await clUsed(db)).toBe(2);
    await run(db, { "2026-11-02": "CL" });
    expect((await requests(db)).filter((r) => r.status === "APPROVED")).toMatchObject([{ totalDays: 1 }]);
    expect(await clUsed(db)).toBe(1);
    expect(await record(db, "2026-11-03")).toMatchObject({ status: "PRESENT" });
  });

  it("keeps a day they checked in, and brings it back when the sheet is corrected", async () => {
    const checkedIn = { facultyId: "u1", status: "PRESENT", source: "BIOMETRIC", checkIn: "08:55" };
    const db = seed({ [`${C}/attendanceRecords/u1_2026-11-02`]: checkedIn });
    await run(db, {});
    expect(await record(db, "2026-11-02")).toEqual(checkedIn);
    await run(db, { "2026-11-02": "A" });
    expect(await record(db, "2026-11-02")).toMatchObject({ status: "ABSENT", replaced: checkedIn });
    await run(db, { "2026-11-02": "P" });
    expect(await record(db, "2026-11-02")).toEqual(checkedIn);
  });

  it("leaves leave approved in the app as it is", async () => {
    const day = new Date(2026, 10, 2);
    const db = seed({ [`${C}/leaveRequests/r1`]: { uid: "u1", status: "APPROVED", leaveTypeCode: "CL", fromDate: { toDate: () => day }, toDate: { toDate: () => day }, totalDays: 1, reason: "Family" } });
    const res = await run(db, { "2026-11-02": "SL" });
    expect(res.people[0].leave).toEqual({});
    expect(res.people[0].notes[0]).toMatch(/already approved/);
    expect(await requests(db)).toHaveLength(1);
  });

  it("won't count leave already imported in Leave History", async () => {
    const first = new Date(2026, 10, 1);
    const db = seed({ [`${C}/leaveRequests/h1`]: { uid: "u1", status: "APPROVED", leaveTypeCode: "CL", fromDate: { toDate: () => first }, toDate: { toDate: () => first }, totalDays: 2, reason: "Imported record" } });
    expect((await run(db, { "2026-11-02": "CL" })).failed[0].error).toMatch(/already imported/);
    expect(await record(db, "2026-11-02")).toBeUndefined();
  });

  it("refuses department faculty, unknown codes and repeated rows", async () => {
    expect((await run(seed(), {}, true, "E2")).failed[0].error).toMatch(/Not in Faculty - College/);
    expect((await run(seed(), { "2026-11-02": "XX" })).failed[0].error).toMatch(/not a code/);
  });
});

describe("marking one day", () => {
  const mark = (db: FakeFirestore, date: string, code: string) =>
    runMonthlyUpload({ db: db as unknown as Firestore, collegeId: "c1", month: MONTH, rows: [{ row: 1, employeeId: "E1", days: { [date]: code } }], apply: true, actor, today: "2026-12-24", onlyMarked: true });

  it("records that day only", async () => {
    const db = seed();
    await mark(db, "2026-11-03", "A");
    expect(await record(db, "2026-11-03")).toMatchObject({ status: "ABSENT" });
    expect(await record(db, "2026-11-02")).toBeUndefined();
    expect(await requests(db)).toHaveLength(0);
  });

  it("changes one day of an uploaded month and keeps the rest", async () => {
    const db = seed();
    await run(db, { "2026-11-02": "CL", "2026-11-05": "A" });
    await mark(db, "2026-11-04", "CL");
    expect(await record(db, "2026-11-05")).toMatchObject({ status: "ABSENT" });
    expect(await record(db, "2026-11-02")).toMatchObject({ status: "ON_LEAVE" });
    expect(await requests(db)).toHaveLength(2);
    expect(await clUsed(db)).toBe(2);
    await mark(db, "2026-11-04", "P");
    expect(await clUsed(db)).toBe(1);
    expect((await requests(db)).filter((r) => r.status === "APPROVED")).toHaveLength(1);
  });
});

describe("the date grid", () => {
  it("saves several dates at once and reads them back", async () => {
    const db = seed();
    await run(db, { "2026-11-05": "A" });
    await runMonthlyUpload({ db: db as unknown as Firestore, collegeId: "c1", month: MONTH, rows: [{ row: 1, employeeId: "E1", days: { "2026-11-02": "CL", "2026-11-03": "SL" } }], apply: true, actor, today: "2026-12-24", onlyMarked: true });
    const [row] = await rangeView(db as unknown as Firestore, "c1", ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-05"], "2026-12-24");
    expect(row.days["2026-11-01"].locked).toBe("Not a working day");
    expect(["2026-11-02", "2026-11-03", "2026-11-05"].map((d) => row.days[d].code)).toEqual(["CL", "SL", "A"]);
  });
});

describe("saving the grid with every day Present", () => {
  it("records Present, Special Casual Leave and On Duty together, and keeps a checked-in day", async () => {
    const checkedIn = { facultyId: "u1", status: "PRESENT", source: "BIOMETRIC", checkIn: "08:55" };
    const db = seed({ [`${C}/attendanceRecords/u1_2026-11-02`]: checkedIn });
    const days = { "2026-11-02": "P", "2026-11-03": "SCL", "2026-11-04": "OD", "2026-11-05": "P" };
    const res = await runMonthlyUpload({ db: db as unknown as Firestore, collegeId: "c1", month: MONTH, rows: [{ row: 1, employeeId: "E1", days }], apply: true, actor, today: "2026-12-24", onlyMarked: true });
    expect(res.failed).toEqual([]);
    expect(res.people[0].leave).toEqual({ SCL: 1, OD: 1 });
    expect(await record(db, "2026-11-02")).toEqual(checkedIn);
    expect(await record(db, "2026-11-03")).toMatchObject({ status: "ON_LEAVE", remarks: "SCL" });
    expect(await record(db, "2026-11-05")).toMatchObject({ status: "PRESENT" });
    const [summary] = await staffSummary(db as unknown as Firestore, "c1", MONTH, "2026-12-24");
    expect(summary.leave).toMatchObject({ SCL: 1, OD: 1 });
  });
});

describe("supporting staff and the summary", () => {
  const admin = {
    [`${C}/supportingStaff/s1`]: { userUid: "s1u", legalName: "KUMAR", mobileNo: "9876500001", staffGroup: "ADMIN", staffCategory: "NON_TECHNICAL", department: "FM", status: "ACTIVE" },
    [`${C}/users/s1u`]: { role: "COLLEGE_STAFF" },
    [`${C}/supportingStaff/s2`]: { userUid: "s2u", legalName: "LATA", employeeId: "S2", staffCategory: "NON_TECHNICAL", status: "ACTIVE" },
    [`${C}/users/s2u`]: { role: "COLLEGE_STAFF" },
  };

  it("lists Admin supporting staff only, by Mobile No when there is no Employee ID", async () => {
    const { people } = await monthlyRoster(seed(admin) as unknown as Firestore, "c1", MONTH, "2026-12-24");
    expect(people.map((p) => p.employeeId).sort()).toEqual(["9876500001", "E1"]);
  });

  it("counts only recorded days - nothing entered is Not Updated, never Absent", async () => {
    const db = seed();
    const before = await staffSummary(db as unknown as Firestore, "c1", MONTH, "2026-12-24");
    expect(before).toMatchObject([{ employeeId: "E1", recordedDays: 0, absent: 0, lopDays: 0 }]);
    await run(db, { "2026-11-02": "CL", "2026-11-05": "A", "2026-11-06": "HD" });
    const [row] = await staffSummary(db as unknown as Firestore, "c1", MONTH, "2026-12-24");
    expect(row).toMatchObject({ absent: 1, halfDays: 1, leave: { CL: 1 }, lopDays: 1.5 });
    expect(row.recordedDays).toBe(row.workingDays);
    const [year] = await staffSummary(db as unknown as Firestore, "c1", "2026", "2026-12-24");
    expect(year).toMatchObject({ absent: 1, leave: { CL: 1 } });
  });
});
