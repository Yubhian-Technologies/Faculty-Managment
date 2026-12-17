import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// The one-time password of a new faculty account: kept where no browser can read it, never in the request
// list, and handed to the College Office once.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, role: "WEBMASTER" }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "me", role: h.role }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/departments/scope", () => ({ getHodDepartmentScope: async () => ({}), editableDepartmentNames: () => ["CSE"] }));
vi.mock("@/lib/firestore/facultyProvisioning", () => ({
  generatePassword: () => "Secret#123",
  provisionFacultyFromOffer: async () => ({ status: "created", facultyId: "f1", employeeId: "E1", generatedPassword: "Secret#123" }),
  linkFacultyToExistingAccount: async () => ({ status: "not_found" }),
}));

import { GET } from "./route";
import { PATCH } from "./[id]/route";

const REQUEST = "colleges/c1/facultyAccountRequests/r1";
const CREDENTIAL = "colleges/c1/facultyAccountCredentials/r1";
const act = (body: Record<string, unknown>) =>
  PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "r1" }) });
const list = async (role: string) => {
  h.role = role;
  return JSON.stringify(await (await GET(new Request("http://x/api"))).json());
};

beforeEach(() => {
  h.role = "WEBMASTER";
  h.db = new FakeFirestore({
    "colleges/c1/users/me": { name: "Me" },
    [REQUEST]: { status: "IN_PROGRESS", offerId: "o1", officialEmail: "a@example.edu", department: "CSE", createdAt: 1 },
  });
});

describe("faculty account credentials", () => {
  it("keeps the password off the request and out of the list", async () => {
    expect((await act({ action: "CREATE_CREDENTIALS" })).status).toBe(200);
    expect(JSON.stringify(h.db.get(REQUEST))).not.toContain("Secret#123");
    expect(h.db.get(REQUEST)).toMatchObject({ credentialResult: { revealed: false } });
    expect(h.db.get(CREDENTIAL)).toMatchObject({ password: "Secret#123" });
    for (const role of ["COLLEGE_OFFICE", "HR", "ACCOUNTS", "PRINCIPAL", "HOD"]) {
      expect(await list(role), role).not.toContain("Secret#123");
    }
  });

  it("reveals it to the College Office once, then deletes it", async () => {
    await act({ action: "CREATE_CREDENTIALS" });
    h.role = "COLLEGE_OFFICE";
    const first = await act({ action: "REVEAL_CREDENTIALS" });
    expect(await first.json()).toEqual({ email: "a@example.edu", password: "Secret#123" });
    expect(h.db.get(CREDENTIAL)).toBeUndefined();
    expect(h.db.get(REQUEST)).toMatchObject({ credentialResult: { revealed: true } });
    expect((await act({ action: "REVEAL_CREDENTIALS" })).status).toBe(410);
  });

  it("still handles a password saved on the request before this change", async () => {
    await h.db.doc(REQUEST).update({ assignedEmail: "old@example.edu", credentialResult: { password: "Legacy#123", revealed: false } });
    const shown = await list("HR");
    expect(shown).not.toContain("Legacy#123");
    expect(shown).toContain('"credentialResult":{"revealed":false}');
    h.role = "COLLEGE_OFFICE";
    expect(await (await act({ action: "REVEAL_CREDENTIALS" })).json()).toEqual({ email: "old@example.edu", password: "Legacy#123" });
    expect(JSON.stringify(h.db.get(REQUEST))).not.toContain("Legacy#123");
  });
});
