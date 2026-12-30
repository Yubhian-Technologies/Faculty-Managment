import type { BugReport } from "@/lib/bugReports/types";

// Typed client for /api/bug-reports. Every call throws an Error carrying the server's message, so screens can show it as is.

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
}

const BASE = "/api/bug-reports";

export type ReportView = "mine" | "all";

export const listReports = async (view: ReportView) =>
  (await call<{ reports: BugReport[] }>(`${BASE}?view=${view}`)).reports;

export const createReport = async (body: { title: string; url: string; description: string; screenshotUrl: string }) =>
  (await call<{ report: BugReport }>(BASE, { method: "POST", body: JSON.stringify(body) })).report;

export const updateReportStatus = async (id: string, status: "IN_PROGRESS" | "RESOLVED", remark?: string) =>
  (await call<{ report: BugReport }>(`${BASE}/${id}`, { method: "PATCH", body: JSON.stringify({ status, remark }) })).report;

export const sendFeedback = async (id: string, body: { fixed: boolean; rating: number; comment?: string }) =>
  (await call<{ report: BugReport }>(`${BASE}/${id}/feedback`, { method: "POST", body: JSON.stringify(body) })).report;

export async function uploadScreenshot(file: File): Promise<string> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch("/api/upload/bug-report", { method: "POST", body: fd });
  const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!res.ok || !data.url) throw new Error(data.error ?? "Unable to upload the screenshot");
  return data.url;
}
