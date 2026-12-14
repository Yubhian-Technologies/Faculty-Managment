// Browser helpers shared by the theatre pages.

/** An API refusal with its HTTP status and machine code (`BUSY`, `TAKEN` ...). */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

async function refreshSessionCookie(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    const { auth } = await import("@/lib/firebase/client");
    if (!auth.currentUser) return false;
    const token = await auth.currentUser.getIdToken(true);
    const r = await fetch("/api/auth/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

export async function api<T = Record<string, unknown>>(
  url: string, method: "GET" | "POST" | "PATCH" | "DELETE" = "GET", body?: unknown, headers?: Record<string, string>
): Promise<T> {
  const init: RequestInit = {
    method,
    cache: "no-store",
    credentials: "same-origin",
    headers: body === undefined && !headers ? undefined : { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  let res = await fetch(url, init);
  if (res.status === 401 && (await refreshSessionCookie())) {
    res = await fetch(url, init);
  }
  const json = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) throw new ApiError(json.error ?? "Unable to complete the request. Try again; if it continues, contact the administrator.", res.status, json.code);
  return json;
}

/** One id per booking / order intent: reuse it for every retry of that intent so the server never does it twice. */
export const newIdempotencyKey = () => crypto.randomUUID();

/** Worth sending again with the SAME key: the server was busy, or the answer may have been lost on the way. */
export function isRetryable(e: unknown): boolean {
  if (e instanceof ApiError) return e.code === "BUSY" || e.status === 429 || e.status === 502 || e.status === 503 || e.status === 504;
  return e instanceof TypeError; // fetch could not reach the server
}

/** `api` that retries retryable failures a few times with growing, randomised waits (same headers, so the same Idempotency-Key). */
export async function apiRetry<T = Record<string, unknown>>(
  url: string, method: "POST" | "PATCH" | "DELETE", body: unknown, headers?: Record<string, string>, tries = 4
): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await api<T>(url, method, body, headers);
    } catch (e) {
      if (i >= tries - 1 || !isRetryable(e)) throw e;
      await new Promise((r) => setTimeout(r, 150 * 2 ** i + Math.random() * 150));
    }
  }
}

const FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true,
});
/** 07/12/2026, 07:30 pm (IST) */
export function fmtWhen(ms: number): string {
  return FMT.format(new Date(ms)).replace(/\b(am|pm)\b/i, (m) => m.toLowerCase());
}

/** epoch ms -> "YYYY-MM-DDTHH:mm" in IST, for a datetime-local box. */
export function toIstLocalInput(ms: number): string {
  const d = new Date(ms + 5.5 * 3600_000);
  return d.toISOString().slice(0, 16);
}

export const audienceLabel = (a: string) => (a === "BOYS" ? "Boys Only" : "Girls Only");
export const rupees = (n: number) => `\u20B9${n.toLocaleString("en-IN")}`;

export { delayLabel } from "./rules";
