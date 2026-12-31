import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Attendance Permissions for Functional Unit members: their unit head lists, gives, accepts and edits them, judged on
// the unit's timings; the HOD sees them read only ("With Unit Head") and is refused WITH_UNIT_HEAD.
// k1 (CHEM faculty) is a member of unit U1 headed by u1 (CSE faculty). k2 is CHEM faculty outside any unit.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  uid: "u1",
  role: "PANEL_MEMBER",
  notified: [] as { toUid: string; title: string; link?: string }[],
}));
const ROUTE = { unitId: "U1", approverUnitId: "U1", approverUnitName: "Exam Cell", headUid: "u1", headCollegeId: "c1", headName: "Dr Unit Head" };
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ collegeId: "c1", uid: h.uid, role: h.role }),
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({ depts: ["CHEM"] }),
  canHodEditDepartment: (s: { depts: string[] }, d: string) => s.depts.includes(d),
  facultyManageableDepartmentNames: (s: { depts: string[] }) => s.depts,
}));
vi.mock("@/lib/attendance/attendanceTimingsServer", () => ({ collegeLateAfter: async () => "08:10", collegeEndTime: async () => "16:30" }));
// The unit's timings: 09:00 cut-off, 17:00 End Time (the college's are 08:10 / 16:30).
vi.mock("@/lib/functionalUnits/attendanceSettings", () => ({
  personLateAfter: async (_db: unknown, _c: string, uid: string) => (uid === "k1" ? "09:00" : "08:10"),
  personEndTime: async (_db: unknown, _c: string, uid: string) => (uid === "k1" ? "17:00" : "16:30"),
}));
vi.mock("@/lib/functionalUnits/leaveRoute", () => ({
  resolveUnitRoute: async (_db: unknown, _c: string, uid: string) => (uid === "k1" ? ROUTE : null),
}));
vi.mock("@/lib/functionalUnits/attendancePermissionUnit", () => ({
  headsPersonsUnit: async (_db: unknown, s: { uid: string }, uid: string) => s.uid === "u1" && uid === "k1",
  unitRoutedUids: async (_db: unknown, _c: string, uids: string[]) => new Set(uids.filter((u) => u === "k1")),
  unitPermissionPeople: async (_db: unknown, s: { uid: string }, unitId: string) => {
    const { UnitError } = await import("@/lib/functionalUnits/rules");
    if (s.uid !== "u1" || unitId !== "U1") throw new UnitError("You do not head this unit.", 403, "FORBIDDEN");
    return [{ uid: "k1", name: "K Devi", department: "CHEM", role: "PANEL_MEMBER" }];
  },
}));
vi.mock("@/lib/leave/lateAttendancePenalty", () => ({ recordLateCheckIn: async () => {}, reverseLateCheckIn: async () => {} }));
vi.mock("@/lib/notify", () => ({
  notify: async (_db: unknown, _c: string, toUid: string, _type: string, title: string, _msg: string, link?: string) => {
    h.notified.push({ toUid, title, link });
  },
  notifyRole: async (_db: unknown, _c: string, role: string, _type: string, title: string, _msg: string, link?: string) => {
    h.notified.push({ toUid: `ROLE:${role}`, title, link });
  },
  getDepartmentHeadUids: async (_db: unknown, _c: string, dept: string) => (dept === "CHEM" ? ["hod1"] : []),
}));
vi.mock("@/lib/faculty/officeOnly", () => ({ officeOnlySetOrNone: async () => ({ facultyIds: new Set<string>(), uids: new Set<string>() }) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => {} }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveFacultyMemberId: async () => "f1" }));
vi.mock("@/lib/timetable/currentPeriod", () => ({ getFacultyPeriodsForDate: async () => [] }));

import { GET, POST } from "./route";
import { PATCH } from "./[id]/route";

const C = "colleges/c1";
const json = (body: unknown, method = "POST") =>
  new Request("http://localhost/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const post = (o: Record<string, unknown> = {}) =>
  POST(json({ from: "2026-12-07", to: "2027-03-31", weekdays: [1, 2, 3, 4, 5, 6], checkInBy: "09:30", reason: "Small child", ...o }));
const perms = () => [...h.db.docs.entries()].filter(([k]) => k.startsWith(`${C}/attendancePermissions/`));
const as = (uid: string, role: string) => { h.uid = uid; h.role = role; };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T06:00:00Z")); // Sat 05/12/2026, 11:30 IST
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.notified = [];
  h.db = new FakeFirestore({
    [`${C}/users/hod1`]: { name: "Dr HOD", role: "HOD", department: "CHEM" },
    [`${C}/users/u1`]: { name: "Dr Unit Head", role: "PANEL_MEMBER", department: "CSE" },
    [`${C}/users/k1`]: { name: "K Devi", role: "PANEL_MEMBER", department: "CHEM" },
    [`${C}/users/k2`]: { name: "K Rao", role: "PANEL_MEMBER", department: "CHEM" },
  });
});
afterEach(() => { vi.useRealTimers(); });

describe("Attendance Permissions: Functional Unit head", () => {
  it("the unit head lists and gives their member's permission, judged on the unit's cut-off; not to others", async () => {
    as("u1", "PANEL_MEMBER");
    const { people } = (await (await GET(new Request("http://localhost/x?unit=U1&people=1"))).json()) as { people: { uid: string }[] };
    expect(people.map((p) => p.uid)).toEqual(["k1"]);

    // 08:30 is after the college's 08:10 but not after the unit's 09:00.
    const early = await post({ uid: "k1", checkInBy: "08:30" });
    expect(early.status).toBe(400);
    expect(((await early.json()) as { error: string }).error).toContain("09:00");

    expect((await post({ uid: "k1" })).status).toBe(201);
    expect(perms()[0][1]).toMatchObject({ uid: "k1", status: "ACTIVE", grantedBy: "u1" });
    expect((await post({ uid: "k2" })).status).toBe(403); // not in their unit

    const list = (await (await GET(new Request("http://localhost/x?unit=U1"))).json()) as { permissions: { uid: string; canEdit: boolean }[] };
    expect(list.permissions).toEqual([expect.objectContaining({ uid: "k1", canEdit: true })]);
    expect((await GET(new Request("http://localhost/x?unit=OTHER"))).status).toBe(403);
  });

  it("the HOD sees a lent member read only and is refused giving or editing", async () => {
    as("u1", "PANEL_MEMBER");
    expect((await post({ uid: "k1" })).status).toBe(201);
    const [path, doc] = perms()[0];

    as("hod1", "HOD");
    const { people } = (await (await GET(new Request("http://localhost/x?people=1"))).json()) as { people: { uid: string }[] };
    expect(people.map((p) => p.uid)).toEqual(["k2"]);
    const list = (await (await GET(new Request("http://localhost/x"))).json()) as { permissions: { uid: string; canEdit: boolean; withUnitHead?: boolean }[] };
    expect(list.permissions.find((p) => p.uid === "k1")).toMatchObject({ canEdit: false, withUnitHead: true });

    const give = await post({ uid: "k1", from: "2027-04-01", to: "2027-04-30" });
    expect(give.status).toBe(403);
    expect(((await give.json()) as { code: string }).code).toBe("WITH_UNIT_HEAD");
    const end = await PATCH(json({ action: "END", reason: "No longer needed", expectedUpdatedAt: doc.updatedAt }, "PATCH"), { params: Promise.resolve({ id: path.split("/").pop()! }) });
    expect(end.status).toBe(403);
    expect(((await end.json()) as { code: string }).code).toBe("WITH_UNIT_HEAD");
  });

  it("a member's own request goes to the unit head, who accepts it", async () => {
    as("k1", "PANEL_MEMBER");
    expect((await post()).status).toBe(201);
    expect(h.notified).toEqual([expect.objectContaining({ toUid: "u1", link: "/functional-units/attendance?tab=permissions" })]);
    const [path, doc] = perms()[0];
    const id = path.split("/").pop()!;

    as("hod1", "HOD");
    const hodTry = await PATCH(json({ action: "APPROVE", expectedUpdatedAt: doc.updatedAt }, "PATCH"), { params: Promise.resolve({ id }) });
    expect(hodTry.status).toBe(403);

    as("u1", "PANEL_MEMBER");
    const ok = await PATCH(json({ action: "APPROVE", expectedUpdatedAt: doc.updatedAt }, "PATCH"), { params: Promise.resolve({ id }) });
    expect(ok.status).toBe(200);
    expect(h.db.docs.get(path)).toMatchObject({ status: "ACTIVE" });
  });
});
