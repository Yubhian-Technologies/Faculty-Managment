import { getAdminAuth } from "@/lib/firebase/admin";
import { verifyPassword } from "@/lib/firebase/authRest";

// "Enter your password to delete": a critical action (a delete that can't be undone) asks the signed-in person for
// their own sign-in password again, checked here on the server. Every login has a Firebase email + password behind
// it (Employee ID / Mobile No / Regd. No sign-ins too - api/auth/employee-login checks the same way), so this works
// for everyone. The client sends it in the request body as `password` (components/shared/PasswordConfirmDialog.tsx).

/** Wrong passwords allowed per person before a pause (per server instance, like every limiter here). */
export const PASSWORD_CONFIRM_LIMIT = 5;
export const PASSWORD_CONFIRM_WINDOW_MS = 15 * 60 * 1000;

export type PasswordConfirmFailure = { status: 400 | 403 | 429; code: "PASSWORD_REQUIRED" | "PASSWORD_INCORRECT" | "PASSWORD_TRIES"; error: string };

/** Reads `password` from a JSON body (a missing / unreadable body = none). */
export async function passwordFromBody(request: Request): Promise<string> {
  const body = (await request.clone().json().catch(() => null)) as { password?: unknown } | null;
  return typeof body?.password === "string" ? body.password : "";
}

// Wrong tries per person: { count, resetAt }. Checked BEFORE the password, so a blocked person can't keep guessing.
const wrongTries = new Map<string, { count: number; resetAt: number }>();
export function resetPasswordConfirmTries(): void { wrongTries.clear(); }

/**
 * Null when `password` is the person's own sign-in password, else the failure to return. After 5 wrong tries in
 * 15 minutes every try is refused (even a right one) until the window ends; a right password clears the count.
 */
export async function checkPasswordConfirm(uid: string, password: string, now = Date.now()): Promise<PasswordConfirmFailure | null> {
  if (!password) return { status: 400, code: "PASSWORD_REQUIRED", error: "Enter your password to confirm." };
  let tries = wrongTries.get(uid);
  if (tries && tries.resetAt <= now) { wrongTries.delete(uid); tries = undefined; }
  if (tries && tries.count >= PASSWORD_CONFIRM_LIMIT) {
    const minutes = Math.max(1, Math.ceil((tries.resetAt - now) / 60_000));
    return { status: 429, code: "PASSWORD_TRIES", error: `Unable to confirm your password. Too many wrong tries; try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` };
  }
  const email = (await (await getAdminAuth()).getUser(uid).catch(() => null))?.email;
  if (!email) return { status: 403, code: "PASSWORD_INCORRECT", error: "Unable to confirm your password. Sign in again and try once more." };
  if ((await verifyPassword(email, password)) === "ok") { wrongTries.delete(uid); return null; }
  if (wrongTries.size > 10_000) wrongTries.clear();
  wrongTries.set(uid, { count: (tries?.count ?? 0) + 1, resetAt: tries?.resetAt ?? now + PASSWORD_CONFIRM_WINDOW_MS });
  return { status: 403, code: "PASSWORD_INCORRECT", error: "Unable to confirm. The password is incorrect." };
}

/** For a route: null to go on, or the JSON response to return. */
export async function requirePasswordConfirm(request: Request, uid: string): Promise<Response | null> {
  const failure = await checkPasswordConfirm(uid, await passwordFromBody(request));
  return failure ? Response.json({ error: failure.error, code: failure.code }, { status: failure.status }) : null;
}
