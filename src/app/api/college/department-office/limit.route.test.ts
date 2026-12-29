import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// The limit of 10 Department Office delegates holds when two appointments arrive together.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ collegeId: "c1", uid: "hod", role: "HOD" }),
  isDepartmentOffice: () => false,
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({ ownDepartmentNames: ["CSE"] }),
  canHodManageFacultyDepartment: () => true,
}));
vi.mock("@/lib/roles/seatEligibility", () => ({ seatBlockReason: async () => null }));
vi.mock("@/lib/faculty/officeOnly", () => ({ officeOnlyBlock: async () => null }));
vi.mock("@/lib/auth/liveRoles", () => ({ forgetHeldRoles: () => {} }));
// The in-memory Firestore has no array transforms: the granted list is written as it would end up.
vi.mock("firebase-admin/firestore", () => ({ FieldValue: { arrayUnion: (v: string) => [v], arrayRemove: () => [] } }));

import { POST } from "./route";

const C = "colleges/c1";
const appoint = (uid: string) => POST(new Request("http://x", { method: "POST", body: JSON.stringify({ uid }) }));
const holders = async () =>
  (await h.db.collection(`${C}/users`).where("seatRoles", "array-contains", "DEPARTMENT_OFFICE").get()).docs.length;

beforeEach(() => {
  const person = { role: "PANEL_MEMBER", department: "CSE" };
  h.db = new FakeFirestore({
    ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`${C}/users/d${i}`, { ...person, seatRoles: ["DEPARTMENT_OFFICE"] }])),
    [`${C}/users/a`]: person,
    [`${C}/users/b`]: person,
  });
});

describe("Department Office delegate limit", () => {
  it("adds only one of two appointments made together at nine", async () => {
    const res = await Promise.all([appoint("a"), appoint("b")]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await holders()).toBe(10);
  });
});
