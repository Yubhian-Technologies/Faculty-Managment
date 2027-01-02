import { beforeEach, describe, expect, it, vi } from "vitest";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

// Faculty leave forwarded by the HOD, approved by the Principal, through the REAL decision route on the emulator:
//   firebase emulators:exec --only firestore --project demo-fw "npx vitest run src/lib/leave/forwardLeave.emulator.test.ts"

const EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = "c-fw";
const who = { uid: "hod", role: "HOD" };
const app = () => (getApps().length ? getApp() : initializeApp({ projectId: "demo-fw" }));

vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => getFirestore(app()), getAdminAuth: () => ({}), getAdminStorage: () => ({}),
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ uid: who.uid, email: `${who.uid}@x.y`, role: who.role, realRole: who.role, roles: [who.role], collegeId: C, locationId: "l" }),
}));

const as = (uid: string, role: string) => Object.assign(who, { uid, role });

describe.skipIf(!EMULATOR)("two-step leave approval (real Firestore)", () => {
  const college = () => getFirestore(app()).collection("colleges").doc(C);
  const stored = async () => (await college().collection("leaveRequests").doc("r1").get()).data()!;
  const patch = async (body: Record<string, unknown>) => {
    const { PATCH } = await import("@/app/api/leave/applications/[id]/route");
    const res = await PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "r1" }) });
    return { status: res.status, json: (await res.json()) as { error?: string; code?: string } };
  };

  const target = async () => {
    const { resolveLeaveTarget } = await import("./leaveTarget");
    return resolveLeaveTarget(getFirestore(app()), C, {
      uid: "fac", routing: undefined, postRouting: { "role:PANEL_MEMBER": "HOD>seat:pr" }, heldRoles: ["PANEL_MEMBER"], fallbackRole: "PANEL_MEMBER",
      department: "CSE", leaveType: null, totalDays: 1, year: new Date().getFullYear(),
    });
  };

  beforeEach(async () => {
    await getFirestore(app()).recursiveDelete(college());
    await college().set({ name: "Test" });
    await college().collection("departments").doc("d1").set({ name: "CSE", hodUid: "hod" });
    await college().collection("users").doc("hod").set({ uid: "hod", name: "Hod", role: "HOD", department: "CSE", isActive: true });
    await college().collection("users").doc("fac").set({ uid: "fac", name: "Fac", role: "PANEL_MEMBER", department: "CSE", isActive: true });
    await college().collection("roleSeats").doc("pr").set({ role: "PRINCIPAL", label: "Principal", holderUid: "prin", holderName: "P", isActive: true });
    const t = await target();
    const day = new Date(new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10));
    await college().collection("leaveRequests").doc("r1").set({
      collegeId: C, uid: "fac", employeeName: "Fac", department: "CSE", leaveTypeCode: "OD", isOtherRequest: false,
      fromDate: day, toDate: day, totalDays: 1, reason: "Work", status: "PENDING_HOD", forwardTo: t.forwardTo,
      createdAt: new Date(), updatedAt: new Date(),
    });
  });

  it("sends it to the HOD with the Principal next, or straight to the Principal when there is no HOD", async () => {
    expect(await target()).toMatchObject({ stages: ["HOD"], forwardTo: { stage: "PRINCIPAL", approverPost: { seatId: "pr" } } });
    await college().collection("departments").doc("d1").update({ hodUid: "" });
    await college().collection("users").doc("hod").delete();
    const direct = await target();
    expect(direct).toMatchObject({ stages: ["PRINCIPAL"], approverPost: { seatId: "pr" } });
    expect(direct.forwardTo).toBeUndefined();
  });

  it("is approved only after the HOD forwards it and the Principal decides", async () => {
    as("prin", "PRINCIPAL");
    expect(await patch({ action: "APPROVE" })).toMatchObject({ status: 403, json: { code: "WAITING_TO_BE_FORWARDED" } });

    as("hod", "HOD");
    expect((await patch({ action: "APPROVE", remarks: "Recommended" })).status).toBe(200);
    const mid = await stored();
    expect(mid).toMatchObject({ status: "PENDING_PRINCIPAL", approverPost: { seatId: "pr" }, forwardAction: { by: "hod", remarks: "Recommended" } });
    expect(mid.forwardTo).toBeUndefined();
    expect(mid.hodAction).toBeUndefined();
    const told = (await college().collection("notifications").get()).docs.map((d) => `${d.get("toUid")}:${d.get("type")}`);
    expect(told).toEqual(expect.arrayContaining(["prin:LEAVE_PENDING_APPROVAL", "fac:LEAVE_FORWARDED"]));

    expect((await patch({ action: "APPROVE" })).status).toBe(403);
    as("other", "PRINCIPAL");
    expect(await patch({ action: "APPROVE" })).toMatchObject({ status: 403, json: { code: "WITH_APPROVER_POST" } });
    as("prin", "PRINCIPAL");
    expect((await patch({ action: "APPROVE" })).status).toBe(200);
    expect(await stored()).toMatchObject({ status: "APPROVED", principalAction: { action: "APPROVED", by: "prin" } });
  });

  it("ends when the HOD rejects it", async () => {
    as("hod", "HOD");
    expect((await patch({ action: "REJECT" })).status).toBe(200);
    expect((await stored()).status).toBe("REJECTED");
  });
});
