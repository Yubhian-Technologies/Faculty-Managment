import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Deleting a question bank deadline asks for the Exam Cell's own password (lib/auth/passwordConfirm.ts); a deadline
// with banks is refused first, before any password is asked.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "ec1", role: "EXAM_CELL" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db, getAdminAuth: async () => ({ getUser: async () => ({ email: "ec@x.in" }) }) }));
vi.mock("@/lib/firebase/authRest", () => ({ verifyPassword: async (_e: string, p: string) => (p === "secret" ? "ok" : "INVALID_LOGIN_CREDENTIALS") }));

import { DELETE } from "./[id]/route";
import { resetPasswordConfirmTries } from "@/lib/auth/passwordConfirm";

const C = "colleges/c1";
const del = (body?: unknown) => DELETE(new Request("http://x", { method: "DELETE", ...(body ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ id: "d1" }) });

beforeEach(() => {
  resetPasswordConfirmTries();
  h.db = new FakeFirestore({ [`${C}/midBankDeadlines/d1`]: { courseKey: "btech", midNumber: 1, deadline: "2027-01-10" } });
});

describe("delete a question bank deadline", () => {
  it("needs the right password", async () => {
    let res = await del();
    expect(res.status).toBe(400);
    res = await del({ password: "nope" });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("PASSWORD_INCORRECT");
    expect(h.db.get(`${C}/midBankDeadlines/d1`)).toBeTruthy();
    expect((await del({ password: "secret" })).status).toBe(200);
    expect(h.db.get(`${C}/midBankDeadlines/d1`)).toBeFalsy();
  });

  it("a deadline with started banks is refused before the password is asked", async () => {
    h.db._set(`${C}/midQuestionBanks/b1`, { deadlineId: "d1" }, false);
    const res = await del();
    expect(res.status).toBe(409);
  });
});
