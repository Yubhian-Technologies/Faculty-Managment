import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: {} as { role: string; seatRoles: string[] } }));

vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => ({
    collection: () => ({
      doc: () => ({
        collection: () => ({
          where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }),
          doc: () => ({ get: async () => ({ exists: true, data: () => h.user }) }),
        }),
      }),
    }),
  }),
}));
vi.mock("@/lib/leave/roleDelegation", () => ({ activeDelegatedRoles: async () => ({ roles: [] }) }));

import { resolveRealRole, forgetHeldRoles } from "./liveRoles";

const realRole = async (role: string, seatRoles: string[]) => {
  h.user = { role, seatRoles };
  forgetHeldRoles("c1", "u1");
  return resolveRealRole({ uid: "u1", role: "HOD", collegeId: "c1" });
};

describe("a Department Office delegate on the server", () => {
  it("is one when the seat is held by a faculty login, not only by a dedicated office login", async () => {
    expect(await realRole("PANEL_MEMBER", ["DEPARTMENT_OFFICE"])).toBe("DEPARTMENT_OFFICE");
    expect(await realRole("DEPARTMENT_OFFICE", [])).toBe("DEPARTMENT_OFFICE");
  });

  it("is not one when the person is also the real HOD", async () => {
    expect(await realRole("PANEL_MEMBER", ["HOD", "DEPARTMENT_OFFICE"])).toBe("HOD");
  });
});
