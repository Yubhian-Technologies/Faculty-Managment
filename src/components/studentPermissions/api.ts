import type { ApprovalRequest } from "@/lib/approvals/types";
import type { PermissionConfig, PermissionLimits, PermissionPayload, PermissionStage } from "@/lib/studentPermissions/types";
import type { PermissionGroup } from "@/lib/studentPermissions/categories";

// Typed client for /api/college/student-permissions. Every call throws an Error
// carrying the server's message, so screens can show it as is.

export type PermissionRequestView = ApprovalRequest<PermissionPayload>;

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to complete the request. Try again.");
  return json;
}

const BASE = "/api/college/student-permissions";

export type { ListView, RequestAction } from "@/lib/studentPermissions/lifecycle";
import type { ListView, RequestAction } from "@/lib/studentPermissions/lifecycle";

/** Requests shown per page; "Load More" asks for the next page with the cursor the server returned. */
export const LIST_PAGE_SIZE = 50;
/** A tab badge asks for one more than it can show ("20+"), so it reads a few documents, not a whole page. */
export const COUNT_CAP = 20;

export interface RequestPage { requests: PermissionRequestView[]; nextBefore: string | null }

/** On the HOD pages the lists are narrowed to the department worked in (see the GET route). Part of the cache keys too. */
export const workAs = (): "&workAs=HOD" | "" => (typeof window !== "undefined" && window.location.pathname.startsWith("/hod") ? "&workAs=HOD" : "");

export const listRequestsPage = (view: ListView, before?: string | null): Promise<RequestPage> =>
  call<RequestPage>(`${BASE}?view=${view}&limit=${LIST_PAGE_SIZE}${before ? `&before=${encodeURIComponent(before)}` : ""}${workAs()}`);

/** How many requests wait in a tab, capped: `more` is true when there are more than `count`. */
export async function countRequests(view: ListView): Promise<{ count: number; more: boolean }> {
  const { requests } = await call<RequestPage>(`${BASE}?view=${view}&limit=${COUNT_CAP + 1}${workAs()}`);
  return { count: Math.min(requests.length, COUNT_CAP), more: requests.length > COUNT_CAP };
}

export const createRequest = async (body: unknown) =>
  (await call<{ requests: PermissionRequestView[] }>(BASE, { method: "POST", body: JSON.stringify(body) })).requests;

export const actOnRequest = async (
  id: string,
  action: RequestAction,
  remark?: string,
  extra?: { version?: number; proofLater?: boolean; files?: { url: string; name: string }[]; pastAttendance?: "KEEP" | "REMOVE"; changes?: Record<string, unknown> },
) =>
  (await call<{ request: PermissionRequestView }>(`${BASE}/${id}`, { method: "PATCH", body: JSON.stringify({ action, remark, ...extra }) })).request;

export interface FormOptions {
  enabled: boolean;
  department: string;
  studentInfo?: { name: string; rollNumber: string; department: string; year: number; section: string; classLabel?: string };
  /** Students only: the first and last date of their academic calendar (the server enforces it for everyone). */
  calendar?: { from: string; to: string } | null;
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

export const loadGuides = async () => (await call<{ faculty: { uid: string; name: string; department: string }[] }>(`${BASE}/guides`)).faculty;

export interface PickerStudent { id: string; rollNumber: string; name: string; department: string; year: number; section: string; courseId?: string; hasLogin: boolean }
/** "courseId:year" per class of these students, sorted; "" when any student's course is unknown (then no limits are shown). */
export const classKeyOf = (students: readonly { courseId?: string; year: number }[]) =>
  students.length && students.every((s) => s.courseId) ? Array.from(new Set(students.map((s) => `${s.courseId}:${s.year}`))).sort().join(",") : "";
export const loadCalendar = async (classes: string) => (await call<{ calendar: { from: string; to: string } | null }>(`${BASE}/options?classes=${encodeURIComponent(classes)}`)).calendar;
export interface PickerSection { id: string; department: string; courseName?: string; courseId?: string; year: number; name: string }
export const lookupSections = async () => (await call<{ sections: PickerSection[] }>(`${BASE}/student-lookup?mode=sections`)).sections;
export const lookupRoster = (sectionId: string) => call<{ students: PickerStudent[]; truncated?: boolean }>(`${BASE}/student-lookup?mode=roster&sectionId=${sectionId}`);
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
export const saveConfig = async (config: PermissionConfig) => (await call<{ config: PermissionConfig }>(`${BASE}/config`, { method: "PUT", body: JSON.stringify({ config, basedOn: config.updatedAt ?? null }) })).config;

export async function uploadProof(file: File): Promise<{ url: string; name: string }> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch("/api/upload/student-permission-proof", { method: "POST", body: fd });
  const json = (await res.json().catch(() => ({}))) as { url?: string; name?: string; error?: string };
  if (!res.ok || !json.url) throw new Error(json.error ?? "Unable to upload the file. Try again.");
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
