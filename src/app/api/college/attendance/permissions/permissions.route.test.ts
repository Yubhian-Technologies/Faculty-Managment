import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Attendance Permissions: faculty & HOD request (no backdates), HOD/Principal accept, reject, modify & accept, cancel, edit, end.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  uid: "k1",
  role: "PANEL_MEMBER",
  added: [] as string[],
  removed: [] as string[],
  notified: [] as { toUid: string; title: string; link?: string }[],
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ collegeId: "c1", uid: h.uid, role: h.role }),
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({ depts: ["CHEM"] }),
  canHodEditDepartment: (s: { depts: string[] }, d: string) => s.depts.includes(d) || d === "CSE-MANAGED",
  // Own + sub-departments only: a branch the HOD only coordinates (CSE-MANAGED) is not theirs here.
  facultyManageableDepartmentNames: (s: { depts: string[] }) => s.depts,
}));
vi.mock("@/lib/attendance/attendanceTimingsServer", () => ({ collegeLateAfter: async () => "08:10", collegeEndTime: async () => "16:30" }));
vi.mock("@/lib/leave/lateAttendancePenalty", () => ({
  recordLateCheckIn: async (_db: unknown, _c: string, _u: string, _n: string, _d: string, day: Date) => { h.added.push(day.toDateString()); },
  reverseLateCheckIn: async (_db: unknown, _c: string, _u: string, day: Date) => { h.removed.push(day.toDateString()); },
}));
vi.mock("@/lib/notify", () => ({
  notify: async (_db: unknown, _c: string, toUid: string, _type: string, title: string, _msg: string, link?: string) => {
    h.notified.push({ toUid, title, link });
  },
  notifyRole: async (_db: unknown, _c: string, role: string, _type: string, title: string, _msg: string, link?: string) => {
    h.notified.push({ toUid: `ROLE:${role}`, title, link });
  },
  getDepartmentHeadUids: async (_db: unknown, _c: string, dept: string) => (dept === "CHEM" ? ["hod1"] : []),
}));
vi.mock("@/lib/faculty/officeOnly", () => ({
  officeOnlySetOrNone: async () => ({ facultyIds: new Set<string>(), uids: new Set<string>(["off1"]) }),
}));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => {} }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveFacultyMemberId: async () => "f1" }));
vi.mock("@/lib/timetable/currentPeriod", () => ({
  getFacultyPeriodsForDate: async () => [{ slot: { periodNumber: 7, subjectName: "Chemistry" }, startTime: "15:40", endTime: "16:30" }],
}));

import { GET, POST } from "./route";
import { PATCH } from "./[id]/route";

const C = "colleges/c1";
const json = (body: unknown, method = "POST") =>
  new Request("http://localhost/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const requestPerm = (o: Record<string, unknown> = {}) =>
  POST(json({ from: "2026-12-05", to: "2027-03-31", weekdays: [1, 2, 3, 4, 5, 6], checkInBy: "08:30", reason: "Small child", ...o }));
const rec = (date: string, v: Record<string, unknown>) =>
  h.db.docs.set(`${C}/attendanceRecords/k1_${date}`, { facultyId: "k1", status: "PRESENT", source: "BIOMETRIC", lateAfter: "08:10", ...v });
const perms = () => [...h.db.docs.entries()].filter(([k]) => k.startsWith(`${C}/attendancePermissions/`));

function asFaculty(uid = "k1") { h.uid = uid; h.role = "PANEL_MEMBER"; }
function asHod(uid = "hod1") { h.uid = uid; h.role = "HOD"; }
function asPrincipal(uid = "prin1") { h.uid = uid; h.role = "PRINCIPAL"; }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T06:00:00Z")); // Sat 05/12/2026, 11:30 IST
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  h.uid = "k1";
  h.role = "PANEL_MEMBER";
  h.added = [];
  h.removed = [];
  h.notified = [];
  h.db = new FakeFirestore({
    [`${C}/users/hod1`]: { name: "Dr HOD", role: "HOD", department: "CHEM" },
    [`${C}/users/hod2`]: { name: "Dr Other HOD", role: "HOD", department: "CSE" },
    [`${C}/users/prin1`]: { name: "Dr Principal", role: "PRINCIPAL", department: "" },
    [`${C}/users/k1`]: { name: "K Devi", role: "PANEL_MEMBER", department: "CHEM" },
    [`${C}/users/o1`]: { name: "Other", role: "PANEL_MEMBER", department: "CSE" },
    [`${C}/users/m1`]: { name: "Managed Branch Faculty", role: "PANEL_MEMBER", department: "CSE-MANAGED" },
    [`${C}/users/off1`]: { name: "Office Faculty", role: "PANEL_MEMBER", department: "CHEM" },
  });
});
afterEach(() => { vi.useRealTimers(); });

describe("Attendance Permissions (Request -> Accept / Reject / Modify)", () => {
  it("faculty cannot submit a backdated request; valid request creates PENDING and notifies HOD", async () => {
    asFaculty("k1");
    const back = await requestPerm({ from: "2026-12-04" });
    expect(back.status).toBe(400);

    const ok = await requestPerm();
    expect(ok.status).toBe(201);
    expect(perms()).toHaveLength(1);
    const [, doc] = perms()[0];
    expect(doc.status).toBe("PENDING");
    expect(h.notified.some((n) => n.toUid === "hod1" && n.link === "/hod/faculty-attendance?tab=permissions")).toBe(true);
  });

  it("refuses overlapping pending or active requests and supports dryRun for checkOutFrom", async () => {
    asFaculty("k1");
    const dry = await requestPerm({ from: "2026-12-07", to: "2026-12-31", weekdays: [1], checkInBy: "", checkOutFrom: "15:30", dryRun: true });
    expect(dry.status).toBe(200);
    expect(((await dry.json()) as { classesAfter: Record<string, unknown[]> }).classesAfter.k1).toHaveLength(1);
    expect(perms()).toHaveLength(0);

    expect((await requestPerm()).status).toBe(201);
    const dup = await requestPerm({ from: "2026-12-10", to: "2026-12-20" });
    expect(dup.status).toBe(409);
    expect(((await dup.json()) as { code: string }).code).toBe("PERMISSION_EXISTS");
  });

  it("HOD accepts a request -> becomes ACTIVE, rejudges today's record, notifies faculty", async () => {
    rec("2026-12-05", { checkIn: "08:25" }); // late under 08:10, excused by 08:30
    asFaculty("k1");
    expect((await requestPerm()).status).toBe(201);
    const [path, created] = perms()[0];
    const id = path.split("/").pop()!;

    asHod("hod1");
    const res = await PATCH(
      json({ action: "APPROVE", expectedUpdatedAt: (created as { updatedAt: string }).updatedAt }, "PATCH"),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(200);
    expect((h.db.get(path) as { status: string }).status).toBe("ACTIVE");
    const d5 = h.db.get(`${C}/attendanceRecords/k1_2026-12-05`) as Record<string, unknown>;
    expect(d5.lateAfter).toBe("08:30");
    expect(h.removed).toHaveLength(1);
    expect(h.notified.some((n) => n.toUid === "k1" && n.title === "Attendance Permission Accepted")).toBe(true);
  });

  it("HOD modifies date range, days, and check-in/out and clicks Done -> accepts with new values and preserves requestedRange", async () => {
    rec("2026-12-05", { checkIn: "08:25" });
    asFaculty("k1");
    expect((await requestPerm({ from: "2026-12-05", to: "2026-12-31", weekdays: [1, 2, 3, 4, 5, 6], checkInBy: "08:30" })).status).toBe(201);
    const [path, created] = perms()[0];
    const id = path.split("/").pop()!;

    asHod("hod1");
    const res = await PATCH(
      json({
        action: "MODIFY_AND_APPROVE",
        from: "2026-12-05",
        to: "2026-12-20",
        weekdays: [1, 3, 5, 6],
        checkInBy: "08:40",
        checkOutFrom: "15:30",
        decisionNote: "Approved for two weeks",
        expectedUpdatedAt: (created as { updatedAt: string }).updatedAt,
      }, "PATCH"),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(200);
    const updated = h.db.get(path) as {
      status: string; from: string; to: string; weekdays: number[]; checkInBy: string; checkOutFrom: string;
      requestedRange: { from: string; to: string; weekdays: number[]; checkInBy: string };
    };
    expect(updated.status).toBe("ACTIVE");
    expect(updated.to).toBe("2026-12-20");
    expect(updated.weekdays).toEqual([1, 3, 5, 6]);
    expect(updated.checkInBy).toBe("08:40");
    expect(updated.checkOutFrom).toBe("15:30");
    expect(updated.requestedRange).toMatchObject({ from: "2026-12-05", to: "2026-12-31", checkInBy: "08:30" });
    expect(h.removed).toHaveLength(1);
    expect(h.notified.some((n) => n.toUid === "k1" && n.title.includes("Modified"))).toBe(true);
  });

  it("HOD rejects a request with a reason -> REJECTED without rejudging attendance", async () => {
    rec("2026-12-05", { checkIn: "08:25" });
    asFaculty("k1");
    await requestPerm();
    const [path, created] = perms()[0];
    const id = path.split("/").pop()!;

    asHod("hod1");
    const bad = await PATCH(
      json({ action: "REJECT", reason: "", expectedUpdatedAt: (created as { updatedAt: string }).updatedAt }, "PATCH"),
      { params: Promise.resolve({ id }) },
    );
    expect(bad.status).toBe(400);

    const res = await PATCH(
      json({ action: "REJECT", reason: "Morning classes scheduled", expectedUpdatedAt: (created as { updatedAt: string }).updatedAt }, "PATCH"),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(200);
    const rejected = h.db.get(path) as { status: string; decisionNote: string };
    expect(rejected.status).toBe("REJECTED");
    expect(rejected.decisionNote).toBe("Morning classes scheduled");
    expect(h.removed).toHaveLength(0);
    expect(h.notified.some((n) => n.toUid === "k1" && n.title === "Attendance Permission Rejected")).toBe(true);
  });

  it("HOD can request using the same endpoint -> routed to Principal/VP; Principal cannot request", async () => {
    asHod("hod1");
    const res = await requestPerm();
    expect(res.status).toBe(201);
    expect(h.notified.some((n) => n.toUid === "ROLE:PRINCIPAL")).toBe(true);

    // HOD cannot see or approve their own request in their HOD queue
    const hodQueue = (await (await GET(new Request("http://localhost/x"))).json()) as { permissions: unknown[] };
    expect(hodQueue.permissions).toHaveLength(0);

    const [path, created] = perms()[0];
    const id = path.split("/").pop()!;
    const selfApprove = await PATCH(
      json({ action: "APPROVE", expectedUpdatedAt: (created as { updatedAt: string }).updatedAt }, "PATCH"),
      { params: Promise.resolve({ id }) },
    );
    expect(selfApprove.status).toBe(403);

    // Principal sees and accepts the HOD's request
    asPrincipal("prin1");
    const prinQueue = (await (await GET(new Request("http://localhost/x"))).json()) as { permissions: { id: string }[] };
    expect(prinQueue.permissions).toHaveLength(1);
    const approve = await PATCH(
      json({ action: "APPROVE", expectedUpdatedAt: (created as { updatedAt: string }).updatedAt }, "PATCH"),
      { params: Promise.resolve({ id }) },
    );
    expect(approve.status).toBe(200);

    // Principal cannot request
    expect((await requestPerm()).status).toBe(403);
  });

  it("faculty can cancel their own pending request; out-of-scope HOD or HOD on office-only faculty is refused", async () => {
    asFaculty("o1");
    await requestPerm();
    const [oPath, oCreated] = perms()[0];
    const oId = oPath.split("/").pop()!;

    asHod("hod1");
    expect((await PATCH(json({ action: "APPROVE", expectedUpdatedAt: (oCreated as { updatedAt: string }).updatedAt }, "PATCH"), { params: Promise.resolve({ id: oId }) })).status).toBe(403);

    asFaculty("o1");
    expect((await PATCH(json({ action: "CANCEL", expectedUpdatedAt: (oCreated as { updatedAt: string }).updatedAt }, "PATCH"), { params: Promise.resolve({ id: oId }) })).status).toBe(200);
    expect((h.db.get(oPath) as { status: string }).status).toBe("CANCELLED");

    asFaculty("off1");
    await requestPerm();
    const offEntry = perms().find(([, v]) => (v as { uid: string }).uid === "off1")!;
    const offId = offEntry[0].split("/").pop()!;
    asHod("hod1");
    expect((await PATCH(json({ action: "APPROVE", expectedUpdatedAt: (offEntry[1] as { updatedAt: string }).updatedAt }, "PATCH"), { params: Promise.resolve({ id: offId }) })).status).toBe(403);
  });

  it("ending an active permission that started today revokes it and counts today late again", async () => {
    rec("2026-12-05", { checkIn: "08:20" });
    asFaculty("k1");
    await requestPerm();
    const [path, created] = perms()[0];
    const id = path.split("/").pop()!;

    asHod("hod1");
    const approved = await (await PATCH(
      json({ action: "APPROVE", expectedUpdatedAt: (created as { updatedAt: string }).updatedAt }, "PATCH"),
      { params: Promise.resolve({ id }) },
    )).json() as { permission: { updatedAt: string } };
    expect(h.removed).toHaveLength(1);

    const res = await PATCH(
      json({ action: "END", reason: "Child care over", expectedUpdatedAt: approved.permission.updatedAt }, "PATCH"),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(200);
    expect((h.db.get(path) as { status: string }).status).toBe("REVOKED");
    expect((h.db.get(`${C}/attendanceRecords/k1_2026-12-05`) as { lateAfter: string }).lateAfter).toBe("08:10");
    expect(h.added).toHaveLength(1);
  });

  it("a stale decision is refused with 409", async () => {
    asFaculty("k1");
    await requestPerm();
    const [path] = perms()[0];
    const id = path.split("/").pop()!;

    asHod("hod1");
    const res = await PATCH(
      json({ action: "APPROVE", expectedUpdatedAt: "old" }, "PATCH"),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(409);
  });

  it("HOD gives a permission directly: ACTIVE at once, only to their own faculty, never twice over the same days", async () => {
    rec("2026-12-05", { checkIn: "08:25" });
    const give = (o: Record<string, unknown> = {}) => requestPerm({ uid: "k1", ...o });

    asHod("hod1");
    const { people } = (await (await GET(new Request("http://localhost/x?people=1"))).json()) as { people: { uid: string }[] };
    expect(people.map((p) => p.uid)).toEqual(["k1"]);
    expect((await give({ uid: "o1" })).status).toBe(403); // another department
    expect((await give({ uid: "off1" })).status).toBe(403); // office-only

    expect((await give()).status).toBe(201);
    const [, doc] = perms()[0];
    expect(doc).toMatchObject({ uid: "k1", status: "ACTIVE", grantedBy: "hod1" });
    expect(h.removed).toHaveLength(1);
    expect(h.notified.some((n) => n.toUid === "k1" && n.title === "Attendance Permission Given")).toBe(true);
    expect((await give()).status).toBe(409);

    asFaculty("o1");
    expect((await give()).status).toBe(403); // faculty can't give one
  });
});
