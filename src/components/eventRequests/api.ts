import type { EventRequest } from "@/lib/eventRequests/types";

// Typed client for /api/college/event-requests. Every call throws an Error carrying the server's message, so screens
// can show it as is.

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
}

const BASE = "/api/college/event-requests";

export type ListView = "mine" | "inbox" | "all";

// Accounts works across a location, so it names the college it is looking at; every other role omits `collegeId`.
const withCollege = (collegeId?: string) => (collegeId ? `&collegeId=${encodeURIComponent(collegeId)}` : "");

export const listRequests = async (view: ListView, collegeId?: string) =>
  (await call<{ requests: EventRequest[] }>(`${BASE}?view=${view}&limit=100${withCollege(collegeId)}`)).requests;

export const fetchReportRequests = async (from: string, to: string) =>
  (await call<{ requests: EventRequest[] }>(`${BASE}/export?from=${from}&to=${to}`)).requests;

export const createRequest =async (body: unknown) =>
  (await call<{ request: EventRequest }>(BASE, { method: "POST", body: JSON.stringify(body) })).request;

export type RequestAction = "APPROVE" | "REJECT" | "CANCEL";
export const actOnRequest = async (id: string, action: RequestAction, remark?: string, collegeId?: string) =>
  (await call<{ request: EventRequest }>(`${BASE}/${id}${collegeId ? `?collegeId=${encodeURIComponent(collegeId)}` : ""}`, { method: "PATCH", body: JSON.stringify({ action, remark }) })).request;

export const editRequest = async (id: string, body: unknown) =>
  (await call<{ request: EventRequest }>(`${BASE}/${id}`, { method: "PATCH", body: JSON.stringify({ ...(body as object), action: "EDIT" }) })).request;

export const deleteRequest = async (id: string) => { await call<{ ok: true }>(`${BASE}/${id}`, { method: "DELETE" }); };

export const submitPlan = async (id: string, body: unknown) =>
  (await call<{ request: EventRequest }>(`${BASE}/${id}/plan`, { method: "POST", body: JSON.stringify(body) })).request;

export const submitClosure = async (id: string, body: unknown) =>
  (await call<{ request: EventRequest }>(`${BASE}/${id}/closure`, { method: "POST", body: JSON.stringify(body) })).request;

export const verifyClosure = async (id: string, collegeId: string, action: "VERIFY" | "RETURN", reason?: string) =>
  (await call<{ request: EventRequest }>(`${BASE}/${id}/closure?collegeId=${encodeURIComponent(collegeId)}`, { method: "PATCH", body: JSON.stringify({ action, reason }) })).request;

export const submitReport = async (id: string, body: unknown) =>
  (await call<{ request: EventRequest }>(`${BASE}/${id}/report`, { method: "POST", body: JSON.stringify(body) })).request;
