import { beforeAll, describe, expect, it } from "vitest";
import { isStatusCookieValid, issueStatusCookieValue, passcodeMatches } from "./statusAccess";
import { signSession } from "@/lib/auth/sessionToken";

beforeAll(() => { process.env.SESSION_SECRET = "test-secret"; });

describe("passcodeMatches", () => {
  it("accepts only the exact passcode", () => {
    expect(passcodeMatches("1234", "1234")).toBe(true);
    expect(passcodeMatches("1235", "1234")).toBe(false);
    expect(passcodeMatches("123", "1234")).toBe(false);
    expect(passcodeMatches("12345", "1234")).toBe(false);
  });
  it("fails closed when no passcode is configured", () => {
    expect(passcodeMatches("", undefined)).toBe(false);
    expect(passcodeMatches("", "")).toBe(false);
  });
});

describe("status cookie", () => {
  it("is valid when fresh, rejected when expired, tampered or of another scope", async () => {
    const now = Date.now();
    const v = await issueStatusCookieValue(now);
    expect(await isStatusCookieValid(v, now)).toBe(true);
    expect(await isStatusCookieValid(v, now + 9 * 3600_000)).toBe(false);
    expect(await isStatusCookieValid(v.slice(0, -2) + "xx", now)).toBe(false);
    expect(await isStatusCookieValid(undefined, now)).toBe(false);
    const other = await signSession({ role: "SUPER_ADMIN", exp: Math.floor(now / 1000) + 3600 });
    expect(await isStatusCookieValid(other, now)).toBe(false);
  });
});
