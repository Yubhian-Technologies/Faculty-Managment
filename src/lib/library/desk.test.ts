import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ covered: [] as string[] }));
vi.mock("@/lib/officeUnits/cover", () => ({ coveredUids: async () => state.covered }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({}) }));
vi.mock("@/lib/officeUnits/server", () => ({
  loadUnitConfigs: async () => ({ Library: { access: { asha: ["books"], ravi: ["loans"] } } }),
  unitHeadOf: async () => null,
}));
vi.mock("@/lib/firebase/admin", () => {
  const users: Record<string, unknown> = { asha: { department: "Library" }, ravi: { department: "Library" }, out: { department: "CSE" } };
  return { getAdminDb: () => ({ collection: () => ({ doc: () => ({ collection: () => ({ doc: (id: string) => ({ get: async () => ({ data: () => users[id] }) }) }) }) }) }) };
});

import { libraryModulesOf } from "./desk";

describe("libraryModulesOf", () => {
  it("is the login's own modules, plus those of a colleague on leave they cover", async () => {
    state.covered = [];
    expect(await libraryModulesOf("c", "asha")).toEqual(["books"]);
    state.covered = ["ravi"];
    expect(await libraryModulesOf("c", "asha")).toEqual(["books", "loans"]);
    // Someone outside the unit who covers a desk colleague gets that colleague's modules only.
    expect(await libraryModulesOf("c", "out")).toEqual(["loans"]);
    state.covered = [];
    expect(await libraryModulesOf("c", "out")).toBeNull();
  });
});
