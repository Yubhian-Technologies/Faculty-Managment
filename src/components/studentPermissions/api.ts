import type { ApprovalRequest } from "@/lib/approvals/types";
import type { PermissionConfig, PermissionLimits, PermissionPayload, PermissionStage } from "@/lib/studentPermissions/types";
import type { PermissionGroup } from "@/lib/studentPermissions/categories";

// Typed client for /api/college/student-permissions. Every call throws an Error
// carrying the server's message, so screens can show it as is.

export type PermissionRequestView = ApprovalRequest<PermissionPayload>;

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
}

const BASE = "/api/college/student-permissions";

export type ListView = "mine" | "inbox" | "oversight";

export const listRequests = async (view: ListView) =>
  (await call<{ requests: PermissionRequestView[] }>(`${BASE}?view=${view}&limit=100`)).requests;

export const createRequest = async (body: unknown) =>
  (await call<{ requests: PermissionRequestView[] }>(BASE, { method: "POST", body: JSON.stringify(body) })).requests;

export type RequestAction =
  | "APPROVE"
  | "REJECT"
  | "CANCEL"
  | "REVOKE"
  | "RETRY"
  | "SUBMIT_PROOF"
  | "VERIFY_PROOF"
  | "RETURN_PROOF"
  | "REJECT_PROOF"
  | "MARK_DOCS_RECEIVED"
  | "EDIT"
  | "RETURN_FOR_CORRECTION"
  | "RESUBMIT"
  | "ADD_DOCUMENTS";
export const actOnRequest = async (
  id: string,
  action: RequestAction,
  remark?: string,
  extra?: { proofLater?: boolean; files?: { url: string; name: string }[]; pastAttendance?: "KEEP" | "REMOVE"; changes?: Record<string, unknown> },
) =>
  (await call<{ request: PermissionRequestView }>(`${BASE}/${id}`, { method: "PATCH", body: JSON.stringify({ action, remark, ...extra }) })).request;

export interface FormOptions {
  enabled: boolean;
  department: string;
  /** Students only: is this student a Class Representative of their section (the Section Feed is theirs alone). */
  isClassRepresentative?: boolean;
  studentInfo?: { name: string; rollNumber: string; department: string; year: number; section: string; classLabel?: string };
  groups: { id: string; label: string; items: { id: string; label: string; enabled: boolean }[] }[];
  limits: PermissionLimits;
  /** Students only: the periods of the student's own class with their times (absent = unknown, the form offers 1-8). */
  periods?: { number: number; start?: string; end?: string }[];
  /** Is proof required for each permission type, for the requester's department (server re-checks on submit). */
  proofRequiredByCategory: Record<string, boolean>;
  /** Is proof collected after the event for each permission type? */
  proofLaterByCategory?: Record<string, boolean>;
}
export const loadOptions = (department?: string) => call<FormOptions>(`${BASE}/options${department ? `?department=${encodeURIComponent(department)}` : ""}`);

export interface PickerStudent { id: string; rollNumber: string; name: string; department: string; year: number; section: string; hasLogin: boolean }
export interface PickerSection { id: string; department: string; courseName?: string; courseId?: string; year: number; name: string }
export const lookupSections = async () => (await call<{ sections: PickerSection[] }>(`${BASE}/student-lookup?mode=sections`)).sections;
export const lookupRoster = async (sectionId: string) => (await call<{ students: PickerStudent[] }>(`${BASE}/student-lookup?mode=roster&sectionId=${sectionId}`)).students;
export const lookupSearch = async (q: string) => (await call<{ students: PickerStudent[] }>(`${BASE}/student-lookup?mode=search&q=${encodeURIComponent(q)}`)).students;

export interface ConfigPayload {
  config: PermissionConfig;
  departments: string[];
  faculty?: { uid: string; name: string; department: string }[];
  groups: PermissionGroup[];
  stages: Record<"STUDENT" | "FACULTY", PermissionStage[]>;
  stageLabels: Record<PermissionStage, string>;
  defaults: { limits: PermissionLimits; route: Record<"STUDENT" | "FACULTY", PermissionStage[]> };
  editor: { college: boolean; departments: string[] | "ALL" };
}
export const loadConfig = () => call<ConfigPayload>(`${BASE}/config`);
export const saveConfig = async (config: PermissionConfig) => (await call<{ config: PermissionConfig }>(`${BASE}/config`, { method: "PUT", body: JSON.stringify({ config }) })).config;

export async function uploadProof(file: File): Promise<{ url: string; name: string }> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch("/api/upload/student-permission-proof", { method: "POST", body: fd });
  const json = (await res.json().catch(() => ({}))) as { url?: string; name?: string; error?: string };
  if (!res.ok || !json.url) throw new Error(json.error ?? "Upload failed");
  return { url: json.url, name: json.name ?? file.name };
}

export interface AuditEntryView {
  id: string;
  action: string;
  at: string;
  actorName: string;
  remark?: string;
  changes?: Record<string, { from: unknown; to: unknown }>;
}
export const loadAudit = async (id: string) => (await call<{ audit?: AuditEntryView[] }>(`${BASE}/${id}?audit=1`)).audit ?? [];

export type RegisterSeat = "OVERSIGHT" | "MENTOR" | "INCHARGE" | "FACULTY";
export interface RegisterStudent { id: string; name: string; rollNumber: string; department: string; year: number; section: string; photoUrl?: string; email?: string; mobile?: string }
export interface RegisterTotals { requests: number; days: number; periods: number; fullDays: number }
export interface RegisterSummaryView extends RegisterTotals { students: (RegisterTotals & { studentId: string; name: string; rollNumber: string })[]; truncated: boolean }

const register = (seat: RegisterSeat, params: Record<string, string | undefined>) => {
  const q = new URLSearchParams({ as: seat });
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  return `${BASE}/register?${q.toString()}`;
};
export const registerPage = (seat: RegisterSeat, p: { studentId?: string; status?: string; before?: string }) =>
  call<{ student?: RegisterStudent; requests: PermissionRequestView[]; nextBefore: string | null }>(register(seat, p));
export const registerSummary = async (seat: RegisterSeat, studentId?: string) =>
  (await call<{ summary: RegisterSummaryView }>(register(seat, { summary: "1", studentId }))).summary;
export const registerSearch = async (seat: RegisterSeat, q: string) =>
  (await call<{ students: RegisterStudent[] }>(`${BASE}/register?as=${seat}&q=${encodeURIComponent(q)}`)).students;
