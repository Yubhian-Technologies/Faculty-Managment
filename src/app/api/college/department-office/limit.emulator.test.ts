import { beforeAll, describe, expect, it, vi } from "vitest";

// The delegate limit on a real Firestore: transactions there run side by side, unlike the in-memory one.
// Skipped unless FIRESTORE_EMULATOR_HOST is set.

vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ collegeId: "limit-c1", uid: "hod", role: "HOD" }),
  isDepartmentOffice: () => false,
}));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({ ownDepartmentNames: ["CSE"] }),
  canHodManageFacultyDepartment: () => true,
}));
vi.mock("@/lib/roles/seatEligibility", () => ({ seatBlockReason: async () => null }));
vi.mock("@/lib/faculty/officeOnly", () => ({ officeOnlyBlock: async () => null }));
vi.mock("@/lib/auth/liveRoles", () => ({ forgetHeldRoles: () => {} }));

describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)("Department Office delegate limit (emulator)", () => {
  beforeAll(async () => {
    const { initializeApp, getApps } = await import("firebase-admin/app");
    if (!getApps().length) initializeApp({ projectId: "demo-ys" });
  });

  it("adds only one of three appointments made together at nine", async () => {
    const { getFirestore } = await import("firebase-admin/firestore");
    const db = getFirestore();
    const users = db.collection("colleges").doc("limit-c1").collection("users");
    for (const d of (await users.get()).docs) await d.ref.delete();
    const person = { role: "PANEL_MEMBER", department: "CSE" };
    for (let i = 0; i < 9; i++) await users.doc(`d${i}`).set({ ...person, seatRoles: ["DEPARTMENT_OFFICE"] });
    for (const id of ["a", "b", "c"]) await users.doc(id).set(person);

    const { POST } = await import("./route");
    const res = await Promise.all(["a", "b", "c"].map((uid) => POST(new Request("http://x", { method: "POST", body: JSON.stringify({ uid }) }))));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect((await users.where("seatRoles", "array-contains", "DEPARTMENT_OFFICE").get()).size).toBe(10);
  }, 60_000);
});
