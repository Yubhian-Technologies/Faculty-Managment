// Small helpers shared by the exam fee screens.
export async function api<T = unknown>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method, cache: "no-store",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to complete the request.");
  return json;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : "Unable to complete the request.");
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus:border-primary focus:outline-none disabled:opacity-50";
