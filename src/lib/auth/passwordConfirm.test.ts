import { beforeEach, describe, expect, it, vi } from "vitest";

// "Enter your password to delete" (lib/auth/passwordConfirm.ts): the person's own sign-in password, checked on the
// server; 5 wrong tries in 15 minutes block every try (even a right one) until the window ends.

const h = vi.hoisted(() => ({ password: "right", emails: { u1: "u1@x.in" } as Record<string, string> }));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminAuth: async () => ({ getUser: async (uid: string) => { if (!h.emails[uid]) throw new Error("no user"); return { email: h.emails[uid] }; } }),
}));
vi.mock("@/lib/firebase/authRest", () => ({ verifyPassword: async (_e: string, p: string) => (p === h.password ? "ok" : "INVALID_LOGIN_CREDENTIALS") }));

import { checkPasswordConfirm, PASSWORD_CONFIRM_WINDOW_MS, requirePasswordConfirm, resetPasswordConfirmTries } from "./passwordConfirm";

const T = 1_000_000_000_000;
beforeEach(() => resetPasswordConfirmTries());

describe("password confirmation for critical actions", () => {
  it("passes the right password; refuses an empty or wrong one", async () => {
    expect(await checkPasswordConfirm("u1", "right", T)).toBeNull();
    expect(await checkPasswordConfirm("u1", "", T)).toMatchObject({ status: 400, code: "PASSWORD_REQUIRED" });
    expect(await checkPasswordConfirm("u1", "wrong", T)).toMatchObject({ status: 403, code: "PASSWORD_INCORRECT", error: "Unable to confirm. The password is incorrect." });
  });

  it("a login with no account is refused", async () => {
    expect(await checkPasswordConfirm("ghost", "right", T)).toMatchObject({ status: 403 });
  });

  it("after 5 wrong tries even the right password is refused until 15 minutes pass", async () => {
    for (let i = 0; i < 5; i++) expect((await checkPasswordConfirm("u1", "wrong", T + i))?.code).toBe("PASSWORD_INCORRECT");
    const blocked = await checkPasswordConfirm("u1", "right", T + 10);
    expect(blocked).toMatchObject({ status: 429, code: "PASSWORD_TRIES" });
    expect(blocked?.error).toMatch(/try again in 15 minutes/);
    expect(await checkPasswordConfirm("u1", "right", T + PASSWORD_CONFIRM_WINDOW_MS)).toBeNull();
  });

  it("a right password clears earlier wrong tries; tries are counted per person", async () => {
    h.emails.u2 = "u2@x.in";
    for (let i = 0; i < 4; i++) await checkPasswordConfirm("u1", "wrong", T);
    expect(await checkPasswordConfirm("u1", "right", T)).toBeNull();
    for (let i = 0; i < 4; i++) await checkPasswordConfirm("u1", "wrong", T);
    expect(await checkPasswordConfirm("u1", "right", T)).toBeNull();
    for (let i = 0; i < 5; i++) await checkPasswordConfirm("u1", "wrong", T);
    expect(await checkPasswordConfirm("u2", "right", T)).toBeNull();
  });

  it("reads the password from the JSON body (no body = asked for one)", async () => {
    const req = (body?: unknown) => new Request("http://x", { method: "DELETE", ...(body ? { body: JSON.stringify(body) } : {}) });
    expect(await requirePasswordConfirm(req({ password: "right" }), "u1")).toBeNull();
    const none = await requirePasswordConfirm(req(), "u1");
    expect(none?.status).toBe(400);
    expect(await none?.json()).toMatchObject({ code: "PASSWORD_REQUIRED" });
  });
});
