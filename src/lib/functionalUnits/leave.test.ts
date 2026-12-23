import { beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

const sent: { collegeId: string; to: string; title: string; message: string; link?: string }[] = [];
vi.mock("@/lib/notify", () => ({
  notify: async (_db: unknown, collegeId: string, to: string, _t: string, title: string, message: string, link?: string) => { sent.push({ collegeId, to, title, message, link }); },
  batchNotify: async () => undefined,
  notifyRole: async (_db: unknown, collegeId: string, role: string, _t: string, title: string, message: string) => { sent.push({ collegeId, to: `role:${role}`, title, message }); },
  getDepartmentHeadUids: async (_db: unknown, _c: string, dept: string) => (dept === "CSE" ? ["hodCse"] : []),
}));
vi.mock("@/lib/departments/hodTree", () => ({ parentHeadUids: async () => [] }));
vi.mock("@/lib/leave/attendanceSync", () => ({ syncApprovedLeaveToAttendance: vi.fn(async () => undefined) }));
vi.mock("@/lib/leave/periodCoverage", () => ({ notifySubstitutes: vi.fn(async () => undefined) }));
vi.mock("@/lib/notifications/workflowNotifications", () => ({ emitWorkflowNotification: vi.fn(async (a: { toUid: string; message: string; collegeId: string }) => { sent.push({ collegeId: a.collegeId, to: a.toUid, title: "WF", message: a.message }); }) }));
vi.mock("@/lib/roles/findUsersByRoles", () => ({ findUsersSnapshot: async () => ({ docs: [{ id: "prVwu" }] }) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn(async () => undefined) }));
vi.mock("@/lib/firestore/collegeSettings", () => ({ loadCollegeSettings: vi.fn(async () => ({ newJoiningYears: 1 })) }));

import { resolveUnitRoute, releaseUnitRoutes } from "./leaveRoute";
import { decideUnitLeave, decideUnitPermission, unitLeaveInbox, unitPermissionInbox } from "./inbox";
import { staffActor } from "./server";
import { approverOf, awaitingApprovalText } from "@/lib/leave/approvalWaiting";

let fake: FakeFirestore;
let db: FirebaseFirestore.Firestore;
const t0 = Timestamp.fromDate(new Date("2026-12-20T04:00:00Z"));
const future = Timestamp.fromDate(new Date("2027-01-15T00:00:00Z"));
const head = (uid: string, collegeId: string, name: string) => ({ uid, collegeId, collegeName: collegeId, facultyId: `f-${uid}`, name, department: "X" });
const actor = (uid: string, collegeId: string) => staffActor(db, { uid, role: "PANEL_MEMBER", collegeId });

function world() {
  fake = new FakeFirestore();
  db = asFirestore(fake);
  fake.seed("colleges/VWU", { name: "VWU", code: "VWU", locationId: "L" });
  fake.seed("colleges/VIT", { name: "VIT", code: "VIT", locationId: "L" });
  fake.seed("colleges/FAR", { name: "Far", code: "FAR", locationId: "L2" });
  fake.seed("locations/L/functionalUnits/M", { locationId: "L", name: "Admission Hub", code: "AH", parentId: null, active: true, head: head("hMain", "VIT", "SITA"), version: 1 });
  fake.seed("locations/L/functionalUnits/S", { locationId: "L", name: "Outreach", code: "OR", parentId: "M", parentName: "Admission Hub", active: true, head: head("hSub", "VWU", "KIRAN"), version: 1 });
  const member = (c: string, uid: string, unitId: string, parentId: string | null, role = "MEMBER") =>
    fake.seed(`colleges/${c}/functionalUnitOf/${uid}`, { personKey: uid, locationId: "L", active: { unitId, unitName: unitId, parentId, role, since: "2026-12-01" } });
  member("VWU", "uRavi", "M", null);
  member("VWU", "uMeena", "S", "M");
  member("VWU", "hSub", "S", "M", "HEAD");
  member("VIT", "hMain", "M", null, "HEAD");
  for (const [c, uid, name] of [["VIT", "hMain", "SITA"], ["VWU", "hSub", "KIRAN"], ["VWU", "uRavi", "RAVI"], ["VWU", "hodCse", "HOD CSE"], ["FAR", "uFar", "FAR"]]) {
    fake.seed(`colleges/${c}/users/${uid}`, { name });
  }
  fake.seed("colleges/VWU/leaveBalances/uRavi_CL_2027", { collegeId: "VWU", uid: "uRavi", leaveTypeCode: "CL", year: 2027, entitled: 12, used: 0, pending: 0 });
}

async function seedLeave(id: string, uid: string, extra: Record<string, unknown> = {}) {
  const unitRoute = await resolveUnitRoute(db, "VWU", uid);
  fake.seed(`colleges/VWU/leaveRequests/${id}`, {
    collegeId: "VWU", uid, employeeName: uid.toUpperCase(), department: "CSE", leaveTypeCode: "CL", isOtherRequest: false,
    fromDate: future, toDate: future, totalDays: 1, reason: "Family function", status: "PENDING_HOD", createdAt: t0, updatedAt: t0,
    ...(unitRoute ? { unitRoute } : {}), ...extra,
  });
}

beforeEach(() => { sent.length = 0; world(); });

describe("functional units: who decides a member's leave", () => {
  it("a member -> their unit's head; a sub-unit member -> the sub-unit head; a sub-unit head -> the main head; the main head -> nobody", async () => {
    expect((await resolveUnitRoute(db, "VWU", "uRavi"))).toMatchObject({ unitId: "M", approverUnitId: "M", headUid: "hMain", headCollegeId: "VIT", headName: "SITA" });
    expect((await resolveUnitRoute(db, "VWU", "uMeena"))).toMatchObject({ unitId: "S", approverUnitId: "S", headUid: "hSub" });
    expect((await resolveUnitRoute(db, "VWU", "hSub"))).toMatchObject({ unitId: "S", approverUnitId: "M", headUid: "hMain" });
    expect(await resolveUnitRoute(db, "VIT", "hMain")).toBeNull();
    expect(await resolveUnitRoute(db, "VWU", "nobody")).toBeNull();
  });

  it("a sub-unit with no head: its members go to the main head", async () => {
    fake.seed("locations/L/functionalUnits/S", { locationId: "L", name: "Outreach", code: "OR", parentId: "M", active: true, head: null, version: 2 });
    expect((await resolveUnitRoute(db, "VWU", "uMeena"))).toMatchObject({ approverUnitId: "M", headUid: "hMain" });
  });

  it("the requester sees 'Unit Head' as who decides", () => {
    const r = { approverUnitName: "Admission Hub" };
    expect(approverOf("PENDING_HOD", r)).toBe("Unit Head (Admission Hub)");
    expect(approverOf("PENDING_HOD")).toBe("HOD");
    expect(awaitingApprovalText("PENDING_HOD", undefined, r)).toMatch(/^Waiting for Unit Head \(Admission Hub\) approval/);
  });
});

describe("functional units: the unit head decides a member's leave in the member's college", () => {
  it("the main head (another college) approves: balance committed, decision marked as the unit head's, member told", async () => {
    await seedLeave("r1", "uRavi");
    const sita = await actor("hMain", "VIT");
    const inbox = await unitLeaveInbox(db, sita, "M");
    expect(inbox.map((r) => [r.id, r.collegeName, r.canDecide])).toEqual([["r1", "VWU", true]]);

    const res = await decideUnitLeave(db, sita, "VWU", "r1", { action: "APPROVE", remarks: "OK" });
    expect(res.status).toBe(200);
    const saved = fake.read("colleges/VWU/leaveRequests/r1")!;
    expect(saved.status).toBe("APPROVED");
    expect(saved.hodAction).toMatchObject({ action: "APPROVED", by: "hMain", byName: "SITA (Unit Head, Admission Hub)", remarks: "OK", byUnitHead: { unitId: "M", unitName: "Admission Hub" } });
    expect(fake.read("colleges/VWU/leaveBalances/uRavi_CL_2027")!.used).toBe(1);
    expect(sent.find((n) => n.to === "uRavi")?.message).toMatch(/approved by your unit head \(SITA, Admission Hub\)/);
    // Decided: no second decision.
    await expect(decideUnitLeave(db, sita, "VWU", "r1", { action: "REJECT", remarks: "x" })).rejects.toThrow(/no longer waiting/);
    expect((await unitLeaveInbox(db, sita, "M"))[0]).toMatchObject({ canDecide: false, decision: { action: "APPROVED" } });
  });

  it("only the deciding unit's head (or the main head for a sub-unit); never anyone else", async () => {
    await seedLeave("r1", "uRavi");
    await seedLeave("r2", "uMeena");
    await expect(decideUnitLeave(db, await actor("hSub", "VWU"), "VWU", "r1", { action: "APPROVE" })).rejects.toThrow(/access/);
    await expect(decideUnitLeave(db, await actor("hodCse", "VWU"), "VWU", "r1", { action: "APPROVE" })).rejects.toThrow(/access/);
    await expect(decideUnitLeave(db, await actor("uFar", "FAR"), "VWU", "r1", { action: "APPROVE" })).rejects.toThrow(/not found/);
    // The sub-unit head decides their member; the main head may too.
    expect((await unitLeaveInbox(db, await actor("hSub", "VWU"), null)).map((r) => r.id)).toEqual(["r2"]);
    expect((await unitLeaveInbox(db, await actor("hMain", "VIT"), "M")).map((r) => r.id).sort()).toEqual(["r1", "r2"]);
    const res = await decideUnitLeave(db, await actor("hSub", "VWU"), "VWU", "r2", { action: "REJECT", remarks: "Admissions week" });
    expect(res.status).toBe(200);
    expect(fake.read("colleges/VWU/leaveRequests/r2")!.status).toBe("REJECTED");
  });

  it("a head change hands the waiting requests to the new head", async () => {
    await seedLeave("r1", "uRavi");
    fake.seed("locations/L/functionalUnits/M", { locationId: "L", name: "Admission Hub", code: "AH", parentId: null, active: true, head: head("hSub", "VWU", "KIRAN"), version: 2 });
    await expect(decideUnitLeave(db, await actor("hMain", "VIT"), "VWU", "r1", { action: "APPROVE" })).rejects.toThrow(/access/);
    expect((await decideUnitLeave(db, await actor("hSub", "VWU"), "VWU", "r1", { action: "APPROVE" })).status).toBe(200);
  });

  it("an 'Other' request is forwarded to the Principal (paid / unpaid needed), as the HOD would", async () => {
    await seedLeave("r3", "uRavi", { leaveTypeCode: null, isOtherRequest: true });
    const sita = await actor("hMain", "VIT");
    expect((await decideUnitLeave(db, sita, "VWU", "r3", { action: "APPROVE" })).status).toBe(400);
    expect((await decideUnitLeave(db, sita, "VWU", "r3", { action: "APPROVE", isPaidLeave: false })).status).toBe(200);
    expect(fake.read("colleges/VWU/leaveRequests/r3")!.status).toBe("PENDING_VICE_PRINCIPAL");
    expect(sent.find((n) => n.to === "prVwu")?.message).toMatch(/forwarded by their unit head \(SITA, Admission Hub\)/);
  });

  it("an expired request can't be decided", async () => {
    await seedLeave("r4", "uRavi", { fromDate: Timestamp.fromDate(new Date("2026-01-05T00:00:00Z")), toDate: Timestamp.fromDate(new Date("2026-01-05T00:00:00Z")) });
    await expect(decideUnitLeave(db, await actor("hMain", "VIT"), "VWU", "r4", { action: "APPROVE" })).rejects.toThrow(/expired/);
  });

  it("leaving the unit hands the waiting requests back to the HOD", async () => {
    await seedLeave("r1", "uRavi");
    expect(await releaseUnitRoutes(db, { collegeId: "VWU", uid: "uRavi" })).toBe(1);
    expect(fake.read("colleges/VWU/leaveRequests/r1")!.unitRoute).toBeUndefined();
    expect(sent.some((n) => n.to === "hodCse" && n.title === "Leave Request Awaiting Approval")).toBe(true);
  });
});

describe("functional units: short permissions", () => {
  it("the unit head approves; a reject needs a note; others are refused", async () => {
    const unitRoute = await resolveUnitRoute(db, "VWU", "uRavi");
    fake.seed("colleges/VWU/permissionRequests/p1", {
      collegeId: "VWU", uid: "uRavi", employeeName: "RAVI", department: "CSE", role: "PANEL_MEMBER", date: "2027-01-10",
      fromTime: "09:00", toTime: "10:00", minutes: 60, reason: "Bank", status: "PENDING_HOD", approverStage: "HOD", unitRoute, updatedAt: t0,
    });
    const sita = await actor("hMain", "VIT");
    expect((await unitPermissionInbox(db, sita, "M")).map((r) => [r.id, r.canDecide])).toEqual([["p1", true]]);
    await expect(decideUnitPermission(db, sita, "VWU", "p1", { action: "REJECT" })).rejects.toThrow(/reason/);
    await expect(decideUnitPermission(db, await actor("hodCse", "VWU"), "VWU", "p1", { action: "APPROVE" })).rejects.toThrow(/access/);
    await decideUnitPermission(db, sita, "VWU", "p1", { action: "APPROVE" });
    expect(fake.read("colleges/VWU/permissionRequests/p1")).toMatchObject({ status: "APPROVED", decidedByName: "SITA (Unit Head, Admission Hub)", pendingKey: null });
    expect(sent.some((n) => n.to === "uRavi" && n.title === "Permission Approved")).toBe(true);
  });
});
