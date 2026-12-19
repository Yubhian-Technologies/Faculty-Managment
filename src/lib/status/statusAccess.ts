import { cookies } from "next/headers";
import { readSession, signSession } from "@/lib/auth/sessionToken";

// Access to the private status page (/admin/status). Not a user role: one shared passcode kept in the
// STATUS_PASSCODE environment variable (never in the repo), exchanged for a short signed cookie.
// Fails closed - with no STATUS_PASSCODE configured nobody gets in.

export const STATUS_COOKIE = "fms-status";
export const STATUS_SESSION_SECONDS = 8 * 60 * 60;

/** Constant-time compare, so a wrong guess leaks nothing through timing. */
export function passcodeMatches(given: string, expected: string | undefined): boolean {
  if (!expected) return false;
  const a = String(given);
  const b = expected;
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export async function issueStatusCookieValue(now = Date.now()): Promise<string> {
  return signSession({ scope: "status", exp: Math.floor(now / 1000) + STATUS_SESSION_SECONDS });
}

export async function isStatusCookieValid(value: string | undefined, now = Date.now()): Promise<boolean> {
  const p = await readSession<{ scope?: string; exp?: number }>(value);
  return !!p && p.scope === "status" && typeof p.exp === "number" && p.exp * 1000 > now;
}

export async function hasStatusAccess(): Promise<boolean> {
  const jar = await cookies();
  return isStatusCookieValid(jar.get(STATUS_COOKIE)?.value);
}
