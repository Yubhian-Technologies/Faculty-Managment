import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Office-Only Faculty: mark (refused while academic work remains - each blocker listed), unmark, guards.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, notified: 0 }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "off1", role: "COLLEGE_OFFICE" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/notify", () => ({ notify: async () => { h.notified++; }, getDepartmentHeadUids: async () => ["hod1"] }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => {} }));
vi.mock("@/lib/leave/leaveStatusToday", () => ({ approvedLeavePartOn: async () => null }));

import { GET, POST } from "./route";
import { officeOnlyBlock, officeOnlySet } from "@/lib/faculty/officeOnly";

const C = "colleges/c1";
const post = (body: unknown) => POST(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const fac = () => h.db.get(`${C}/facultyMembers/f1`) as Record<string, unknown>;
const blockersOf = async () => ((await (await post({ facultyId: "f1", action: "MARK", dryRun: true })).json()) as { blockers: { kind: string }[] }).blockers.map((b) => b.kind).sort();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T06:00:00Z"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.notified = 0;
  h.db = new FakeFirestore({
    [`${C}/users/off1`]: { name: "Office Head", role: "COLLEGE_OFFICE" },
    [`${C}/users/u1`]: { name: "K Devi", role: "PANEL_MEMBER", department: "CHEM" },
    [`${C}/facultyMembers/f1`]: { legalName: "K Devi", department: "CHEM", designation: "ASSISTANT_PROFESSOR", userUid: "u1", status: "ACTIVE" },
    [`${C}/facultyMembers/f2`]: { name: "Gone", department: "CHEM", userUid: "u2", status: "RESIGNED" },
  });
});
afterEach(() => { vi.useRealTimers(); });

describe("Office-Only Faculty", () => {
  it("nothing academic: marks, reads back as Office-Only, notifies the person and the HOD", async () => {
    expect(await blockersOf()).toEqual([]);
    const res = await post({ facultyId: "f1", action: "MARK", reason: "Posted to the Administrative Office" });
    expect(res.status).toBe(200);
    expect(fac().officeOnly).toMatchObject({ reason: "Posted to the Administrative Office", byName: "Office Head" });
    expect(h.notified).toBe(2);
    expect(await officeOnlyBlock(h.db as never, "c1", { facultyId: "f1" })).toMatch(/Office-Only/);
    expect(await officeOnlyBlock(h.db as never, "c1", { uid: "u1" })).toMatch(/Office-Only/);
    expect((await officeOnlySet(h.db as never, "c1")).uids.has("u1")).toBe(true);
    const list = (await (await GET()).json()) as { people: { id: string; name: string }[]; candidates: { id: string }[]; cards: { total: number } };
    expect(list.people.map((p) => p.id)).toEqual(["f1"]);
    expect(list.people[0].name).toBe("K DEVI"); // records carry legalName, not name
    expect(list.candidates.map((c) => c.id)).toEqual([]); // f2 is resigned
    expect(list.cards.total).toBe(1);
  });

  it("lists every piece of academic work and refuses until it is moved", async () => {
    h.db.docs.set(`${C}/teachingAssignments/a1`, { facultyId: "f1", subjectName: "Chemistry", sectionName: "A" });
    h.db.docs.set(`${C}/teachingAssignments/a0`, { facultyId: "f1", subjectName: "Old", isPast: true });
    h.db.docs.set(`${C}/students/s1`, { mentorUid: "u1", name: "S", rollNumber: "R1", status: "REGULAR" });
    h.db.docs.set(`${C}/students/s2`, { mentorUid: "u1", name: "T", status: "DISCONTINUED" });
    h.db.docs.set(`${C}/sections/sec1`, { facultyInchargeUid: "u1", name: "A", department: "CHEM" });
    h.db.docs.set(`${C}/timetableIncharges/t1`, { uid: "u1", courseName: "B.Tech", year: 1 });
    h.db.docs.set(`${C}/users/u1`, { name: "K Devi", role: "PANEL_MEMBER", department: "CHEM", seatRoles: ["HOD", "EXAM_CELL"] });
    h.db.docs.set(`${C}/classAdjustments/x1`, { facultyIds: ["f1"], date: "2026-12-07", status: "PENDING" });
    h.db.docs.set(`${C}/classAdjustments/x2`, { facultyIds: ["f1"], date: "2026-12-01", status: "ACCEPTED" });
    h.db.docs.set(`${C}/invigilationDuties/d1`, { facultyId: "f1", date: "2026-12-10", status: "PUBLISHED" });
    h.db.docs.set(`${C}/invigilationDuties/d2`, { facultyId: "f1", date: "2026-12-10", status: "CANCELLED" });
    h.db.docs.set(`${C}/midBankDeadlines/dl1`, { deadline: "2026-12-20" });
    h.db.docs.set(`${C}/midBankDeadlines/dl0`, { deadline: "2026-11-20" });
    h.db.docs.set(`${C}/midBankAssignments/m1`, { facultyIds: ["f1"], deadlineId: "dl1", subjectName: "Chemistry" });
    h.db.docs.set(`${C}/midBankAssignments/m0`, { facultyIds: ["f1"], deadlineId: "dl0", subjectName: "Old" });
    expect(await blockersOf()).toEqual(["ADJUSTMENT", "INCHARGE", "INVIGILATION", "MENTEE", "POST", "SETTER", "TEACHING", "TT_INCHARGE"]);
    const res = await post({ facultyId: "f1", action: "MARK", reason: "x" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("OFFICE_ONLY_BLOCKED");
    expect(fac().officeOnly).toBeUndefined();
  });

  it("refuses a resigned person, a second mark, an unmark of someone not marked, and a blank reason", async () => {
    expect((await post({ facultyId: "f2", action: "MARK", reason: "x" })).status).toBe(409);
    expect((await post({ facultyId: "f1", action: "UNMARK", reason: "x" })).status).toBe(409);
    expect((await post({ facultyId: "f1", action: "MARK", reason: " " })).status).toBe(400);
    expect((await post({ facultyId: "f1", action: "MARK", reason: "x" })).status).toBe(200);
    expect((await post({ facultyId: "f1", action: "MARK", reason: "x" })).status).toBe(409);
  });

  it("unmark clears it and keeps the history", async () => {
    await post({ facultyId: "f1", action: "MARK", reason: "Office work" });
    expect((await post({ facultyId: "f1", action: "UNMARK", reason: "Back to teaching" })).status).toBe(200);
    expect(fac().officeOnly).toBeUndefined();
    expect((fac().officeOnlyHistory as { action: string }[]).map((x) => x.action)).toEqual(["MARKED", "UNMARKED"]);
    expect(await officeOnlyBlock(h.db as never, "c1", { facultyId: "f1" })).toBeNull();
  });
});
