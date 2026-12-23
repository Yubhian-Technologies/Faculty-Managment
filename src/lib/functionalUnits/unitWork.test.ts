import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

// Unit Permission: a sub-unit's student works at the unit in class periods. The class period shows "Unit Permission",
// locked ABSENT until the unit marks them Present (then locked PRESENT, counted attended). Faculty can't change it.

vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn(async () => true) }));

import { applyOnDutyToEntries, coverOf, loadOnDutyDay, mergeMarkUpdates, unitSourceId } from "@/lib/studentAttendance/onDuty";
import { lockTagOf } from "@/lib/studentAttendance/lockTag";
import { cancelUnitWork, cleanPeriods, giveUnitWork, listUnitWork, markUnitWork } from "./unitWork";
import { staffActor } from "./server";
import type { StudentAttendanceEntry } from "@/types";

const NOW = new Date("2026-12-23T05:00:00Z"); // 10:30 IST
const TODAY = "2026-12-23";
const TOMORROW = "2026-12-24";
let fake: FakeFirestore;
let db: FirebaseFirestore.Firestore;
const head = (uid: string, collegeId: string, name: string) => ({ uid, collegeId, collegeName: collegeId, facultyId: `f-${uid}`, name, department: "X" });
const actor = (uid: string, collegeId: string) => staffActor(db, { uid, role: "PANEL_MEMBER", collegeId });

function session(id: string, date: string, periodNumber: number, entries: StudentAttendanceEntry[], status = "SUBMITTED") {
  fake.seed(`colleges/VWU/studentAttendance/${id}`, { date, sectionName: "A", year: 1, periodNumber, status, entries, presentCount: entries.filter((e) => e.status === "PRESENT").length });
}
const entriesOf = (id: string) => (fake.read(`colleges/VWU/studentAttendance/${id}`) as { entries: StudentAttendanceEntry[] }).entries;

beforeEach(() => {
  fake = new FakeFirestore();
  db = asFirestore(fake);
  fake.seed("colleges/VWU", { name: "VWU", code: "VWU", locationId: "L" });
  fake.seed("colleges/VIT", { name: "VIT", code: "VIT", locationId: "L" });
  fake.seed("locations/L/functionalUnits/M", { locationId: "L", name: "Admission Hub", code: "AH", parentId: null, active: true, head: head("hMain", "VIT", "SITA"), version: 1 });
  fake.seed("locations/L/functionalUnits/S", { locationId: "L", name: "Vishnu Tech Hub", code: "VTH", parentId: "M", active: true, head: head("hSub", "VWU", "KIRAN"), version: 1 });
  for (const [c, uid, name] of [["VIT", "hMain", "SITA"], ["VWU", "hSub", "KIRAN"], ["VWU", "uPlain", "PLAIN"]]) fake.seed(`colleges/${c}/users/${uid}`, { name, role: "PANEL_MEMBER" });
  fake.seed("colleges/VWU/students/stA", { name: "ASHA", rollNumber: "26A01", department: "CSE", year: 1, section: "A", status: "REGULAR" });
  fake.seed("colleges/VWU/students/stB", { name: "BALU", rollNumber: "26A02", department: "CSE", year: 1, section: "A", status: "REGULAR" });
  fake.seed("locations/L/functionalUnitMembers/S__VWU__S_stA", { locationId: "L", unitId: "S", unitName: "Vishnu Tech Hub", active: true, from: "2026-12-01", requestId: "r1",
    person: { kind: "STUDENT", collegeId: "VWU", collegeName: "VWU", recordId: "stA", name: "ASHA", department: "CSE", rollNumber: "26A01", year: 1, section: "A" } });
  fake.seed("locations/L/functionalUnitMembers/S__VWU__F_fX", { locationId: "L", unitId: "S", unitName: "Vishnu Tech Hub", active: true, from: "2026-12-01", requestId: "r2",
    person: { kind: "FACULTY", collegeId: "VWU", collegeName: "VWU", recordId: "fX", uid: "uX", name: "X", department: "CSE" } });
});

describe("the lock rules (pure)", () => {
  const e = (status: StudentAttendanceEntry["status"]): StudentAttendanceEntry => ({ studentId: "s", rollNumber: "1", name: "S", status });
  it("a unit permission is a locked ABSENT; the unit's Present a locked PRESENT; faculty marks are refused", () => {
    const day = { byStudent: { s: { [unitSourceId("w", false)]: [1, 2] } }, labels: { w: "Tech Hub" } };
    const [a] = applyOnDutyToEntries([e("PRESENT")], day, 1);
    expect(a).toMatchObject({ status: "ABSENT", locked: "UNIT", lockLabel: "Tech Hub", previousStatus: "PRESENT" });
    expect(mergeMarkUpdates([a], new Map([["s", "PRESENT"]]))[0].status).toBe("ABSENT");
    expect(applyOnDutyToEntries([e(null)], day, 3)[0]).toMatchObject({ status: null });
    const present = { byStudent: { s: { [unitSourceId("w", true)]: [1, 2] } }, labels: { w: "Tech Hub" } };
    expect(applyOnDutyToEntries([a], present, 1)[0]).toMatchObject({ status: "PRESENT", locked: "UNIT", previousStatus: "PRESENT" });
    expect(lockTagOf(a).text).toBe("Unit Permission (Tech Hub)");
  });
  it("an official duty outranks it; it outranks a gate pass", () => {
    expect(coverOf({ "perm:1": "ALL", [unitSourceId("w", false)]: "ALL" }, 1)).toBe("ON_DUTY");
    expect(coverOf({ "gatepass:g": [1], [unitSourceId("w", true)]: [1] }, 1)).toBe("UNIT_PRESENT");
    expect(coverOf({ "gatepass:g": [1], [unitSourceId("w", false)]: [1] }, 1)).toBe("UNIT");
  });
  it("periods: the whole day or 1-12", () => {
    expect(cleanPeriods("ALL")).toBe("ALL");
    expect(cleanPeriods([3, 1, 3])).toEqual([1, 3]);
    expect(() => cleanPeriods([])).toThrow();
    expect(() => cleanPeriods([13])).toThrow();
  });
});

describe("Unit Permission flow", () => {
  it("given by the sub-unit head: a class already marked becomes Unit Permission (Absent); unit Present makes it Present", async () => {
    session("p1", TODAY, 1, [{ studentId: "stA", rollNumber: "26A01", name: "ASHA", status: "PRESENT" }, { studentId: "stB", rollNumber: "26A02", name: "BALU", status: "ABSENT" }]);
    session("p4", TODAY, 4, [{ studentId: "stA", rollNumber: "26A01", name: "ASHA", status: "PRESENT" }]);
    const work = await giveUnitWork(db, await actor("hSub", "VWU"), { unitId: "S", date: TODAY, periods: [1, 2], reason: "Admission desk", memberIds: ["S__VWU__S_stA"] }, NOW);
    expect(work.students).toEqual([expect.objectContaining({ key: "VWU__stA", section: "A", year: 1 })]);
    expect(entriesOf("p1")[0]).toMatchObject({ status: "ABSENT", locked: "UNIT", lockLabel: "Vishnu Tech Hub" });
    expect(entriesOf("p1")[1]).toMatchObject({ status: "ABSENT" });
    expect(entriesOf("p1")[1].locked).toBeUndefined();
    expect(entriesOf("p4")[0]).toMatchObject({ status: "PRESENT" }); // period 4 not covered
    // a period opened later gets it from the day's document
    const day = await loadOnDutyDay(db, "VWU", TODAY);
    expect(applyOnDutyToEntries([{ studentId: "stA", rollNumber: "", name: "", status: null }], day, 2)[0]).toMatchObject({ status: "ABSENT", locked: "UNIT" });

    const marked = await markUnitWork(db, await actor("hSub", "VWU"), work.id, { marks: { VWU__stA: "PRESENT" }, version: work.version }, NOW);
    expect(marked.marks).toEqual({ VWU__stA: "PRESENT" });
    expect(entriesOf("p1")[0]).toMatchObject({ status: "PRESENT", locked: "UNIT" });
    expect((fake.read("colleges/VWU/studentAttendance/p1") as { presentCount: number }).presentCount).toBe(1);

    await markUnitWork(db, await actor("hMain", "VIT"), work.id, { marks: { VWU__stA: "ABSENT" } }, NOW); // the main head too
    expect(entriesOf("p1")[0]).toMatchObject({ status: "ABSENT", locked: "UNIT" });
    await expect(markUnitWork(db, await actor("hSub", "VWU"), work.id, { marks: { VWU__stA: "PRESENT" }, version: 1 }, NOW)).rejects.toMatchObject({ status: 409 });
    await expect(cancelUnitWork(db, await actor("hSub", "VWU"), work.id, NOW)).rejects.toMatchObject({ status: 409 });
    expect((await listUnitWork(db, await actor("hSub", "VWU"), "S", NOW)).map((w) => w.id)).toEqual([work.id]);
  });

  it("cancel before the day gives the class periods back", async () => {
    session("t1", TOMORROW, 1, [{ studentId: "stA", rollNumber: "26A01", name: "ASHA", status: null }], "DRAFT");
    const work = await giveUnitWork(db, await actor("hSub", "VWU"), { unitId: "S", date: TOMORROW, periods: "ALL", reason: "Event duty", memberIds: ["S__VWU__S_stA"] }, NOW);
    expect(entriesOf("t1")[0]).toMatchObject({ status: "ABSENT", locked: "UNIT" });
    await expect(markUnitWork(db, await actor("hSub", "VWU"), work.id, { marks: { VWU__stA: "PRESENT" } }, NOW)).rejects.toMatchObject({ code: "NOT_YET" });
    const c = await cancelUnitWork(db, await actor("hSub", "VWU"), work.id, NOW);
    expect(c.status).toBe("CANCELLED");
    expect(entriesOf("t1")[0].status).toBeNull();
    expect(entriesOf("t1")[0].locked).toBeUndefined();
    const day = await loadOnDutyDay(db, "VWU", TOMORROW);
    expect(coverOf(day?.byStudent.stA, 1)).toBeNull();
  });

  it("refusals: not the head, a past date, a faculty member, no reason", async () => {
    const base = { unitId: "S", date: TODAY, periods: [1], reason: "Desk", memberIds: ["S__VWU__S_stA"] };
    await expect(giveUnitWork(db, await actor("uPlain", "VWU"), base, NOW)).rejects.toMatchObject({ status: 403 });
    await expect(giveUnitWork(db, await actor("hSub", "VWU"), { ...base, date: "2026-12-22" }, NOW)).rejects.toThrow("past");
    await expect(giveUnitWork(db, await actor("hSub", "VWU"), { ...base, memberIds: ["S__VWU__F_fX"] }, NOW)).rejects.toMatchObject({ code: "STALE" });
    await expect(giveUnitWork(db, await actor("hSub", "VWU"), { ...base, reason: "" }, NOW)).rejects.toThrow("work");
  });
});
