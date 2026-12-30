import { afterEach, describe, expect, it, vi } from "vitest";

// M4: a long bulk run stops itself and says what is left, instead of being cut off half way.
const h = vi.hoisted(() => ({ made: [] as string[] }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "o1", role: "COLLEGE_OFFICE" }) }));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminAuth: async () => ({}),
  getAdminDb: () => ({
    collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ name: "S" }) }) }), add: async () => {} }) }) }),
  }),
}));
vi.mock("@/lib/students/provisionLogin", () => ({
  StudentLoginError: class extends Error {},
  provisionStudentLogin: async (_db: unknown, _auth: unknown, _c: string, id: string) => {
    h.made.push(id);
    vi.setSystemTime(Date.now() + 200_000); // each login is slow
    return { alreadyExisted: false, loginEmail: `${id}@x.in` };
  },
}));
vi.mock("@/lib/students/passwordPolicy", () => ({ studentPasswordError: () => null }));

import { POST } from "./route";

afterEach(() => vi.useRealTimers());

describe("bulk create login", () => {
  it("returns the students it had no time for as not processed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const res = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ studentIds: ["a", "b", "c"], password: "Passw0rd!" }) }));
    const body = await res.json();
    expect(h.made).toEqual(["a", "b"]);
    expect(body.created).toHaveLength(2);
    expect(body.skipped).toEqual([{ id: "c", reason: expect.stringContaining("Not processed") }]);
  });
});
