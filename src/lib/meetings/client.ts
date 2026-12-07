import type { Capabilities } from "./access";
import type {
  Meeting, MeetingAction, MeetingConfig, MeetingPerson, MeetingRecord, RecordSectionDef, SectionValue, AttendanceMark,
} from "@/types/meeting";

// Browser-side adapter for the meeting API: one place that knows the URLs, the JSON shapes and the error body
// ({ error, code? }). Components never call fetch directly, so a route change is a one-file change.

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
  get stale() { return this.code === "STALE"; }
}

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method, cache: "no-store",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((data as { error?: string }).error ?? "Unable to complete the request. Try again.", res.status, (data as { code?: string }).code);
  return data as T;
}

const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export type ActionView = MeetingAction & { can: { submit: boolean; review: boolean; edit: boolean; remove: boolean } };
export interface MeetingDetailData {
  meeting: Meeting;
  record: MeetingRecord | null;
  config: { sections: RecordSectionDef[] };
  actions: ActionView[];
  can: Capabilities;
}
export interface Page<T> { items: T[]; nextCursor: string | null }
export interface ListQuery { scope: string; status?: string; departmentId?: string; cursor?: string | null; limit?: number }

export interface ActionInput {
  title: string; details: string; responsibility: string; deadline: string; assigneeUid: string;
  mappings: { label: string; value: string }[]; linkedItemIds: string[];
}

const M = "/api/college/meetings";
const A = "/api/college/meeting-actions";

export const meetingsApi = {
  list: (q: ListQuery) => call<Page<Meeting>>(`${M}${qs({ scope: q.scope, status: q.status, departmentId: q.departmentId, cursor: q.cursor, limit: q.limit })}`),
  detail: (id: string) => call<MeetingDetailData>(`${M}/${id}`),
  create: (body: Record<string, unknown>) => call<{ meeting: Meeting }>(M, "POST", body),
  config: () => call<MeetingConfig>(`${M}/config`),
  saveConfig: (body: MeetingConfig) => call<{ config: MeetingConfig }>(`${M}/config`, "PUT", body),
  people: (departmentId?: string) => call<{ department: { id: string; name: string }; people: MeetingPerson[] }>(`${M}/people${qs({ departmentId })}`),
  decide: (id: string, body: { decision: "ACCEPT" | "DECLINE" | "PROPOSE"; remark?: string; date?: string; startTime?: string }) =>
    call<{ meeting: Meeting }>(`${M}/${id}/decision`, "POST", body),
  answerProposal: (id: string, body: { accept: boolean; reason?: string }) => call<{ meeting: Meeting }>(`${M}/${id}/proposal`, "POST", body),
  cancel: (id: string, reason: string) => call<{ meeting: Meeting }>(`${M}/${id}/cancel`, "POST", { reason }),
  plan: (id: string, body: { coordinatorUid: string; participantUids: string[]; reason?: string }) => call<{ meeting: Meeting }>(`${M}/${id}/plan`, "PUT", body),
  saveRecord: (id: string, body: { sections: Record<string, SectionValue>; attendance: Record<string, AttendanceMark>; rev: number; submit?: boolean }) =>
    call<{ meeting: Meeting; record: MeetingRecord }>(`${M}/${id}/record`, "PUT", body),
  close: (id: string) => call<{ meeting: Meeting }>(`${M}/${id}/close`, "POST", {}),
  addAction: (id: string, body: ActionInput) => call<{ action: MeetingAction }>(`${M}/${id}/actions`, "POST", body),
  editAction: (id: string, body: ActionInput & { rev: number }) => call<{ action: MeetingAction }>(`${A}/${id}`, "PATCH", body),
  removeAction: (id: string) => call<{ id: string }>(`${A}/${id}`, "DELETE"),
  submitAction: (id: string, summary: string) => call<{ action: MeetingAction }>(`${A}/${id}/submit`, "POST", { summary }),
  reviewAction: (id: string, body: { decision: "ACCEPT" | "RETURN"; remark?: string; rev: number }) => call<{ action: MeetingAction }>(`${A}/${id}/review`, "POST", body),
  myActions: (state: string, cursor?: string | null) => call<Page<MeetingAction>>(`${A}${qs({ state, cursor })}`),
};

/** Management is read only and always works inside one college. */
export const managementMeetingsApi = {
  colleges: () => call<{ colleges: { id: string; name: string }[] }>("/api/management/colleges"),
  list: (collegeId: string, q: { status?: string; cursor?: string | null }) =>
    call<Page<Meeting>>(`/api/management/meetings${qs({ collegeId, status: q.status, cursor: q.cursor })}`),
  detail: (collegeId: string, id: string) => call<MeetingDetailData>(`/api/management/meetings/${id}${qs({ collegeId })}`),
};
