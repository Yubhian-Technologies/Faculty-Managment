import type { GatePassAction, GatePassBlocker, GatePassPeriodChoice, GatePassView } from "@/lib/gatePasses/types";

// Typed client for /api/college/gate-passes. Every call throws an Error carrying the server's message.

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to complete the request. Try again; if it continues, contact the administrator.");
  return json;
}

const BASE = "/api/college/gate-passes";

export type GatePassListView = "mine" | "inbox" | "department";

/** On the HOD pages a list follows "Working as": only the picked department's students. */
const workAs = () => (typeof window !== "undefined" && window.location.pathname.startsWith("/hod") ? "&workAs=HOD" : "");
export const fetchPasses = async (view: GatePassListView) => (await call<{ passes: GatePassView[] }>(`${BASE}?view=${view}${workAs()}`)).passes;
export const fetchEligible = async () => (await call<{ eligible: boolean }>(`${BASE}?view=eligibility`)).eligible;
export interface RequestStateView { blocker: GatePassBlocker | null; periods: GatePassPeriodChoice[] }
export const fetchRequestState = async () => call<RequestStateView>(`${BASE}?view=status`);
export const fetchPass = async (id: string) => (await call<{ pass: GatePassView }>(`${BASE}/${id}`)).pass;
export const raisePass = async (body: { reason: string; periods: number[]; graceMinutes?: number }) =>
  (await call<{ pass: GatePassView }>(BASE, { method: "POST", body: JSON.stringify(body) })).pass;
export const actOnPass = async (id: string, action: GatePassAction, remark?: string, graceMinutes?: number) =>
  (await call<{ pass: GatePassView }>(`${BASE}/${id}`, { method: "POST", body: JSON.stringify({ action, remark, graceMinutes }) })).pass;
