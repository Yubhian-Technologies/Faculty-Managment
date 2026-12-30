import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// The HOD resets the check-in registration of their own Department supporting staff, and of nobody else's.
const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, removed: [] as string[] }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "hod1", role: "HOD" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/attendance/registrationNotice", () => ({ noticeRegistration: async () => {} }));
vi.mock("@/lib/attendance/passkeys", () => ({ removeAllPasskeys: async (_d: unknown, _c: string, uid: string) => { h.removed.push(uid); } }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({}),
  canHodManageFacultyDepartment: (_s: unknown, department: string) => department === "CSE",
}));

import { POST } from "./face-registration/reset/route";

const C = "colleges/c1";
const reset = (staffId: string) =>
  POST(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ staffId }) }));

describe("HOD reset of a supporting staff member's check-in registration", () => {
  beforeEach(() => {
    h.removed = [];
    h.db = new FakeFirestore({
      [`${C}/supportingStaff/mine`]: { userUid: "s1", department: "CSE", staffGroup: "DEPT" },
      [`${C}/supportingStaff/other`]: { userUid: "s2", department: "ECE", staffGroup: "DEPT" },
      [`${C}/supportingStaff/college`]: { userUid: "s3", department: "CSE", staffGroup: "COLLEGE" },
      [`${C}/supportingStaff/nologin`]: { department: "CSE", staffGroup: "DEPT" },
      [`${C}/users/s1`]: { faceEmbedding: [1], faceRegisteredAt: new Date() },
      [`${C}/users/s2`]: { faceEmbedding: [1] },
    });
  });

  const user = async (uid: string) => (await h.db.doc(`${C}/users/${uid}`).get()).data() as Record<string, unknown>;

  it("removes their phone and face", async () => {
    expect((await reset("mine")).status).toBe(200);
    expect(h.removed).toEqual(["s1"]);
    expect((await user("s1")).faceEmbedding).toBeUndefined();
  });

  it("another department's, a College group record, or a missing one is not found and left as it is", async () => {
    for (const id of ["other", "college", "gone"]) expect((await reset(id)).status).toBe(404);
    expect(h.removed).toEqual([]);
    expect((await user("s2")).faceEmbedding).toEqual([1]);
  });

  it("needs a login account", async () => {
    expect((await reset("nologin")).status).toBe(400);
  });
});
