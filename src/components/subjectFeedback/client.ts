"use client";

// Shared fetch for the subject feedback pages: JSON in / out, a refused call throws the server's message.
export async function fbApi<T>(url: string, method: "GET" | "POST" | "PUT" | "PATCH" = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to complete the request. Try again; if it continues, contact the administrator.");
  return json;
}

export const todayIST = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
export const addDaysIso = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const romanYear = (y: number) => ["", "I", "II", "III", "IV", "V", "VI"][y] ?? String(y);
