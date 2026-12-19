// "Is this person registered for self check-in?" as the attendance pages ask it. A request that FAILED (an expired
// login, a server error, a dropped connection) is not an answer: it must never be shown as "not registered", which
// sends a registered person to the Register button.

export type RegistrationCheck =
  | { ok: true; registered: boolean }
  | { ok: false; message: string };

export const REGISTRATION_CHECK_FAILED = "Unable to check your registration. Try again; if it continues, reload the page.";
export const REGISTRATION_CHECK_SESSION = "Your session has expired. Sign in again to continue.";

export async function checkRegistration(): Promise<RegistrationCheck> {
  try {
    const res = await fetch("/api/college/attendance/face-registration");
    if (res.status === 401) return { ok: false, message: REGISTRATION_CHECK_SESSION };
    if (!res.ok) return { ok: false, message: REGISTRATION_CHECK_FAILED };
    const json = await res.json() as { registered?: unknown };
    if (typeof json.registered !== "boolean") return { ok: false, message: REGISTRATION_CHECK_FAILED };
    return { ok: true, registered: json.registered };
  } catch {
    return { ok: false, message: REGISTRATION_CHECK_FAILED };
  }
}
