import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Attendance Permissions: give (with backdated days judged again), refuse an overlap / someone out of scope, edit, end.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, role: "HOD", added: [] as string[], removed: [] as string[], notified: 0 }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "hod1", role: h.role }) }));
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
vi.mock("@/lib/notify", () => ({ notify: async () => { h.notified++; } }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => {} }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveFacultyMemberId: async () => "f1" }));
vi.mock("@/lib/timetable/currentPeriod", () => ({
  getFacultyPeriodsForDate: async () => [{ slot: { periodNumber: 7, subjectName: "Chemistry" }, startTime: "15:40", endTime: "16:30" }],
}));

import { GET, POST } from "./route";
import { PATCH } from "./[id]/route";

const C = "colleges/c1";
const json = (body: unknown, method = "POST") => new Request("http://localhost/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const give = (o: Record<string, unknown> = {}) => POST(json({ uids: ["k1"], from: "2026-12-01", to: "2027-03-31", weekdays: [1, 2, 3, 4, 5, 6], checkInBy: "08:30", reason: "Small child", ...o }));
const rec = (date: string, v: Record<string, unknown>) => h.db.docs.set(`${C}/attendanceRecords/k1_${date}`, { facultyId: "k1", status: "PRESENT", source: "BIOMETRIC", lateAfter: "08:10", ...v });
const perms = () => [...h.db.docs.entries()].filter(([k]) => k.startsWith(`${C}/attendancePermissions/`));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T06:00:00Z")); // Sat 05/12/2026, 11:30 IST
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  h.role = "HOD"; h.added = []; h.removed = []; h.notified = 0;
  h.db = new FakeFirestore({
    [`${C}/users/hod1`]: { name: "Dr HOD", role: "HOD", department: "CHEM" },
    [`${C}/users/k1`]: { name: "K Devi", role: "PANEL_MEMBER", department: "CHEM" },
    [`${C}/users/o1`]: { name: "Other", role: "PANEL_MEMBER", department: "CSE" },
    [`${C}/users/hod2`]: { name: "Dr Other HOD", role: "HOD", department: "CSE" },
    [`${C}/users/m1`]: { name: "Managed Branch Faculty", role: "PANEL_MEMBER", department: "CSE-MANAGED" },
  });
});
afterEach(() => { vi.useRealTimers(); });

describe("Attendance Permissions", () => {
  it("a backdated grant re-judges recorded days: under 08:30 no longer late, after it still late", async () => {
    rec("2026-12-01", { checkIn: "08:33" }); // still late (after 08:30)
    rec("2026-12-03", { checkIn: "08:28" }); // no longer late
    rec("2026-12-05", { checkIn: "08:32" }); // today, still late
    const res = await give();
    expect(res.status).toBe(201);
    expect(perms()).toHaveLength(1);
    expect(h.removed).toHaveLength(1);
    expect(h.added).toHaveLength(0);
    const d3 = h.db.get(`${C}/attendanceRecords/k1_2026-12-03`) as Record<string, unknown>;
    expect(d3.lateAfter).toBe("08:30");
    expect(d3.attendancePermission).toMatchObject({ checkInBy: "08:30", baseLateAfter: "08:10" });
    expect(h.notified).toBe(1);
  });

  it("refuses someone outside the HOD's departments (a coordinated branch too), and an overlapping second one", async () => {
    expect((await POST(json({ uids: ["o1"], from: "2026-12-05", to: "2026-12-31", weekdays: [1], checkInBy: "08:30", reason: "x" }))).status).toBe(403);
    expect((await POST(json({ uids: ["m1"], from: "2026-12-05", to: "2026-12-31", weekdays: [1], checkInBy: "08:30", reason: "x" }))).status).toBe(403);
    expect((await give()).status).toBe(201);
    const again = await give({ from: "2026-12-10", to: "2026-12-20" });
    expect(again.status).toBe(409);
    expect(((await again.json()) as { code: string }).code).toBe("PERMISSION_EXISTS");
  });

  it("an overlap is refused before the dry run", async () => {
    await give();
    const dry = await POST(json({ uids: ["k1"], from: "2026-12-07", to: "2026-12-31", weekdays: [1], checkOutFrom: "15:30", reason: "x", dryRun: true }));
    expect(dry.status).toBe(409);
  });

  it("dry run on a clean person returns the classes", async () => {
    const dry = await POST(json({ uids: ["k1"], from: "2026-12-07", to: "2026-12-31", weekdays: [1], checkOutFrom: "15:30", reason: "x", dryRun: true }));
    expect(dry.status).toBe(200);
    expect(((await dry.json()) as { classesAfter: Record<string, unknown[]> }).classesAfter.k1).toHaveLength(1);
    expect(perms()).toHaveLength(0);
  });

  it("ending it from today puts today's cut-off back and counts today late again", async () => {
    rec("2026-12-05", { checkIn: "08:20" });
    await give();
    expect(h.removed).toHaveLength(1); // today 08:20 excused by 08:30
    const [path, data] = perms()[0];
    const id = path.split("/").pop()!;
    const res = await PATCH(json({ action: "END", reason: "Child care over", expectedUpdatedAt: (data as { updatedAt: string }).updatedAt }, "PATCH"), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(200);
    expect((h.db.get(path) as { to: string }).to).toBe("2026-12-04");
    expect((h.db.get(`${C}/attendanceRecords/k1_2026-12-05`) as { lateAfter: string }).lateAfter).toBe("08:10");
    expect(h.added).toHaveLength(1);
  });

  it("a stale edit is refused", async () => {
    await give();
    const [path] = perms()[0];
    const res = await PATCH(json({ action: "EDIT", from: "2026-12-01", to: "2027-01-31", weekdays: [1, 2, 3, 4, 5, 6], checkInBy: "08:40", reason: "x", expectedUpdatedAt: "old" }, "PATCH"), { params: Promise.resolve({ id: path.split("/").pop()! }) });
    expect(res.status).toBe(409);
  });

  it("the list shows the HOD's own department; the Principal sees all and may give to an HOD", async () => {
    await give();
    const list = (await (await GET(new Request("http://localhost/x"))).json()) as { permissions: unknown[]; people: { uid: string }[] };
    expect(list.permissions).toHaveLength(1);
    // Only the HOD's own department: not the coordinated branch's faculty (m1) or another department's (o1).
    expect(list.people.map((p) => p.uid)).toEqual(["k1"]);
    h.role = "PRINCIPAL";
    const p = (await (await GET(new Request("http://localhost/x"))).json()) as { people: { uid: string }[] };
    // Never themselves (the signed-in uid is hod1 here); another HOD, yes.
    expect(p.people.map((x) => x.uid).sort()).toEqual(["hod2", "k1", "m1", "o1"]);
  });
});
