import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

const sent: { to: string; title: string }[] = [];
vi.mock("@/lib/notify", () => ({
  notify: async (_db: unknown, _c: string, to: string, _t: string, title: string) => { sent.push({ to, title }); },
  notifyRole: async () => undefined,
}));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async (_db: unknown, _c: string, uid: string) => ({ ownDepartmentNames: uid === "hod" ? ["CSE"] : [], childDepartmentNames: [] }),
  facultyManageableDepartmentNames: (s: { ownDepartmentNames: string[] }) => s.ownDepartmentNames,
  canHodManageAssignment: async (_d: unknown, _c: string, scope: { ownDepartmentNames: string[] }, _a: unknown, a: { department?: string }) => scope.ownDepartmentNames.includes(a.department ?? ""),
}));
vi.mock("@/lib/budget/departmentScope", () => ({
  resolveHodDepartments: async (_db: unknown, _c: string, uid: string) => (uid === "hod" ? ["CSE"] : []),
  resolveUserName: async (_db: unknown, _c: string, uid: string) => uid,
}));
// The move itself is "Replace Faculty" (tested with it): here only who holds the subject, and that history stays put.
const moves: { to: string; keepHistory?: boolean }[] = [];
let database: FakeFirestore;
vi.mock("@/lib/teaching/replaceFaculty", () => ({
  replaceAssignmentFaculty: async (i: { assignmentId: string; newFacultyId: string; keepHistory?: boolean }) => {
    moves.push({ to: i.newFacultyId, keepHistory: i.keepHistory });
    const path = `colleges/c1/teachingAssignments/${i.assignmentId}`;
    database.seed(path, { ...database.read(path)!, facultyId: i.newFacultyId });
    return { ok: true, newUid: "u", oldUid: "v", fromFacultyName: "A", toFacultyName: "B" };
  },
}));
vi.mock("@/lib/faculty/transferRequests", () => ({
  sourceDepartments: async (_db: unknown, _c: string, uid: string) => {
    const own = uid === "hod" ? ["CSE"] : [];
    return { scope: { ownDepartmentNames: own, childDepartmentNames: [] }, names: own };
  },
  handoverItems: async (_db: unknown, _c: string, _u: string, facultyId: string) => ({
    assignments: database.list("colleges/c1/teachingAssignments").filter((a) => a.facultyId === facultyId).map((a) => ({ id: a.id, label: String(a.subjectName) })),
    counselees: [],
  }),
  colleagues: async () => [{ id: "fb", name: "Faculty B", department: "CSE", hasLogin: true }],
}));
vi.mock("@/lib/timetable/facultyOverlap", () => ({
  loadTimingLookup: async () => ({ lookup: () => null }),
  describeCell: (c: { day: string; periodNumber: number }) => `${c.day} period ${c.periodNumber}`,
  findOverlap: (c: { day: string; periodNumber: number }, others: { day: string; periodNumber: number }[]) =>
    others.find((o) => o.day === c.day && o.periodNumber === c.periodNumber) ?? null,
}));
vi.mock("@/lib/attendance/istTime", async (orig) => ({ ...(await orig<object>()), istDateKey: () => today }));
let today = "2027-01-01";

import { actOnReplacement, longLeaves, planView, replacementActions, savePlan } from "./longLeaveReplacement";

const hod = { uid: "hod", role: "HOD", collegeId: "c1" };
const incharge = { uid: "tt", role: "PANEL_MEMBER", collegeId: "c1" };
const stranger = { uid: "x", role: "PANEL_MEMBER", collegeId: "c1" };
const c = "colleges/c1";

function seed(status = "PENDING_HOD") {
  database = new FakeFirestore();
  database.seed(`${c}/leaveRequests/r1`, {
    uid: "ua", employeeName: "Faculty A", department: "CSE", isLongLeave: true, status,
    fromDate: "2027-01-10", toDate: "2027-03-31",
  });
  database.seed(`${c}/facultyMembers/fa`, { userUid: "ua" });
  database.seed(`${c}/teachingAssignments/a1`, { facultyId: "fa", sectionId: "s1", sectionName: "A", courseId: "bt", year: 2, subjectName: "Data Structures" });
  database.seed(`${c}/timetableIncharges/bt_year2`, { uid: "tt" });
  database.seed(`${c}/sections/s2`, { name: "B" });
  database.seed(`${c}/timetableSlots/1`, { assignmentId: "a1", facultyId: "fa", day: "Mon", periodNumber: 2, courseId: "bt", year: 2, sectionId: "s1" });
  database.seed(`${c}/timetableSlots/2`, { assignmentId: "a9", facultyId: "fb", day: "Mon", periodNumber: 2, courseId: "bt", year: 3, sectionId: "s2", subjectName: "Networks" });
}
const db = () => asFirestore(database);
const approve = () => database.seed(`${c}/leaveRequests/r1`, { ...database.read(`${c}/leaveRequests/r1`)!, status: "APPROVED" });
const freeTheClash = () => database.seed(`${c}/timetableSlots/2`, { ...database.read(`${c}/timetableSlots/2`)!, periodNumber: 5 });
const save = () => savePlan(db(), hod, "r1", [{ assignmentId: "a1", toFacultyId: "fb" }]);

describe("long leave replacement", () => {
  beforeEach(() => { sent.length = 0; moves.length = 0; today = "2027-01-01"; seed(); });

  it("lets the HOD pick before approval and tells the Timetable Incharge", async () => {
    expect((await longLeaves(db(), hod)).map((l) => l.requestId)).toEqual(["r1"]);
    expect(await save()).toMatchObject({ ok: true, data: { saved: 1 } });
    expect(sent).toEqual([{ to: "tt", title: "Long Leave Replacement" }]);
    const [action] = await replacementActions(db(), incharge);
    expect(action).toMatchObject({ stage: "WAITING_APPROVAL", toFacultyName: "Faculty B" });
    expect(action.conflicts).toEqual(["Mon period 2: already has Networks (Section B)"]);
    expect(await replacementActions(db(), stranger)).toEqual([]);
  });

  it("applies only when approved, inside the window and without clashes", async () => {
    await save();
    const id = "r1_a1";
    expect(await actOnReplacement(db(), incharge, id, "APPLY")).toMatchObject({ ok: false, error: "The leave is not approved yet." });
    approve();
    expect(await actOnReplacement(db(), incharge, id, "APPLY")).toMatchObject({ ok: false, error: "This replacement can be applied from 09/01/2027." });
    today = "2027-01-09";
    expect((await actOnReplacement(db(), incharge, id, "APPLY") as { error: string }).error).toContain("Move the clashing periods first.");
    freeTheClash();
    expect(await actOnReplacement(db(), stranger, id, "APPLY")).toMatchObject({ ok: false, status: 403 });
    expect(await actOnReplacement(db(), incharge, id, "APPLY")).toMatchObject({ ok: true });
    expect(moves).toEqual([{ to: "fb", keepHistory: true }]);
    // The HOD still sees it, and can't change it now.
    const view = await planView(db(), hod, "r1");
    expect(view.ok && view.data.rows).toEqual([expect.objectContaining({ assignmentId: "a1", status: "APPLIED", toFacultyId: "fb" })]);
    expect(await savePlan(db(), hod, "r1", [{ assignmentId: "a1", toFacultyId: "" }])).toMatchObject({ ok: true, data: { saved: 0 } });
  });

  it("asks for the hand back once the leave is over and returns the subject", async () => {
    await save(); approve(); freeTheClash(); today = "2027-01-10";
    await actOnReplacement(db(), incharge, "r1_a1", "APPLY");
    expect((await replacementActions(db(), incharge))[0].stage).toBe("IN_PLACE");
    today = "2027-04-01";
    expect((await replacementActions(db(), incharge))[0].stage).toBe("TO_HAND_BACK");
    expect(await actOnReplacement(db(), incharge, "r1_a1", "HAND_BACK")).toMatchObject({ ok: true });
    expect(moves.at(-1)).toEqual({ to: "fa", keepHistory: true });
    expect(await replacementActions(db(), incharge)).toEqual([]);
  });

  it("drops a pick when the leave is rejected, and refuses other departments", async () => {
    await save();
    database.seed(`${c}/leaveRequests/r1`, { ...database.read(`${c}/leaveRequests/r1`)!, status: "REJECTED" });
    expect(await replacementActions(db(), incharge)).toEqual([]);
    expect(await longLeaves(db(), hod)).toEqual([]);
    seed();
    expect(await planView(db(), { uid: "otherHod", role: "HOD", collegeId: "c1" }, "r1")).toMatchObject({ ok: false, status: 403 });
  });
});
