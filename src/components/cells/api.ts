import type { AttendanceStatus, AutoKey, EventSlot, Registration } from "@/lib/cells/registration";
import type { FormView, StudentEventView } from "@/lib/cells/registrationService";
import type { CellView } from "@/lib/cells/service";
import type { CellCoordinator, CellEventRequest, CellFormationRequest } from "@/lib/cells/types";

// Typed client for /api/college/cells. Every call throws an Error carrying the server's message, so screens can show it as is.

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Unable to complete the request (${res.status}).`);
  return json;
}

const BASE = "/api/college/cells";
export type View = "mine" | "inbox" | "all" | "published";
export type Action = "APPROVE" | "REJECT" | "CANCEL";

export const fetchCells = async () => call<{ cells: CellView[]; departments: string[] }>(BASE);

export const listFormations = async (view: View) => (await call<{ requests: CellFormationRequest[] }>(`${BASE}/formations?view=${view}&limit=100`)).requests;
export const raiseFormation = async (body: unknown) => (await call<{ request: CellFormationRequest }>(`${BASE}/formations`, { method: "POST", body: JSON.stringify(body) })).request;
export const actOnFormation = async (id: string, action: Action, remark?: string) =>
  (await call<{ request: CellFormationRequest }>(`${BASE}/formations/${id}`, { method: "PATCH", body: JSON.stringify({ action, remark }) })).request;

export const departmentFaculty = async (cellId: string, department: string) =>
  (await call<{ faculty: { id: string; uid: string; name: string }[] }>(`${BASE}/${cellId}/coordinators?department=${encodeURIComponent(department)}`)).faculty;
export const addCoordinator = async (cellId: string, facultyId: string) =>
  (await call<{ coordinator: CellCoordinator }>(`${BASE}/${cellId}/coordinators`, { method: "POST", body: JSON.stringify({ facultyId }) })).coordinator;
export const removeCoordinator = async (cellId: string, facultyId: string) => { await call<{ ok: true }>(`${BASE}/${cellId}/coordinators?facultyId=${encodeURIComponent(facultyId)}`, { method: "DELETE" }); };

export const listEvents = async (view: View) => (await call<{ requests: CellEventRequest[] }>(`${BASE}/events?view=${view}&limit=100`)).requests;
export const raiseEvent = async (cellId: string, body: unknown) => (await call<{ request: CellEventRequest }>(`${BASE}/${cellId}/events`, { method: "POST", body: JSON.stringify(body) })).request;
export const actOnEvent = async (id: string, action: Action, remark?: string) =>
  (await call<{ request: CellEventRequest }>(`${BASE}/events/${id}`, { method: "PATCH", body: JSON.stringify({ action, remark }) })).request;

// ── registration ─────────────────────────────────────────────────────────────

export const fetchForm = async (eventId: string) => (await call<{ form: FormView | null }>(`${BASE}/events/${eventId}/form`)).form;
export const saveForm = async (eventId: string, body: unknown) => (await call<{ form: FormView }>(`${BASE}/events/${eventId}/form`, { method: "PUT", body: JSON.stringify(body) })).form;
export const setFormClosed = async (eventId: string, closed: boolean) => (await call<{ form: FormView }>(`${BASE}/events/${eventId}/form`, { method: "PATCH", body: JSON.stringify({ closed }) })).form;
export const fetchMyForms = async () => (await call<{ forms: FormView[] }>(`${BASE}/forms`)).forms;
export const fetchOverseenForms = async () => (await call<{ forms: FormView[] }>(`${BASE}/forms?view=overseen`)).forms;
export const fetchRegistrations = async (eventId: string) => call<{ registrations: Registration[]; canMark: boolean; canManage: boolean; branches: string[] | null; slotted: boolean; slots: EventSlot[] }>(`${BASE}/events/${eventId}/registrations`);
export const saveSlots = async (eventId: string, slots: EventSlot[]) => (await call<{ slots: EventSlot[] }>(`${BASE}/events/${eventId}/slots`, { method: "PATCH", body: JSON.stringify({ action: "SAVE", slots }) })).slots;
export const assignSlot = async (eventId: string, slotId: string | null, studentIds: string[]) => { await call<{ ok: true }>(`${BASE}/events/${eventId}/slots`, { method: "PATCH", body: JSON.stringify({ action: "ASSIGN", slotId, studentIds }) }); };
export const saveAttendance = async (eventId: string, entries: { studentId: string; status: AttendanceStatus | null; remark?: string }[]) => { await call<{ ok: true }>(`${BASE}/events/${eventId}/registrations`, { method: "PATCH", body: JSON.stringify({ entries }) }); };

// The student's side.
export const fetchStudentEventList = async () => (await call<{ events: StudentEventView[] }>("/api/college/student/cells?view=all")).events;
export const fetchStudentEvents = async () => (await call<{ events: { form: FormView; registered: boolean }[] }>("/api/college/student/cells")).events;
export const fetchStudentForm = async (eventId: string) => call<{ form: FormView; profile: Record<AutoKey, string>; registration: Registration | null; slot: EventSlot | null }>(`/api/college/student/cells/${eventId}`);
export const submitStudentRegistration = async (eventId: string, answers: Record<string, string | string[]>) =>
  (await call<{ registration: Registration }>(`/api/college/student/cells/${eventId}`, { method: "POST", body: JSON.stringify({ answers }) })).registration;
