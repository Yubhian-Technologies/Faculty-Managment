// Browser helpers shared by the theatre pages.

export async function api<T = Record<string, unknown>>(url: string, method: "GET" | "POST" | "PATCH" | "DELETE" = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    cache: "no-store",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to complete the request. Try again; if it continues, contact the administrator.");
  return json;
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
