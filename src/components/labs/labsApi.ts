import type { DayOfWeek, Lab, LabFreeWindow, LabPersonType, LabRoleDefinition, LabWeekSchedule } from "@/types";

// The browser's one door to the lab APIs: typed calls, and every failure becomes an Error whose message is the
// server's own sentence (already in the UI language), so a component only has to show `err.message`.

const FALLBACK = "Unable to complete the request. Try again; if it continues, contact the administrator.";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init ? { ...init, headers: { "Content-Type": "application/json", ...init.headers } } : undefined);
  } catch {
    throw new Error("Unable to reach the server. Check your connection and try again.");
  }
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !json) throw new Error(json?.error ?? FALLBACK);
  return json;
}

export interface LabListResponse {
  labs: Lab[];
  roles?: LabRoleDefinition[];
  rolesAreDefault?: boolean;
  canManage: boolean;
  /** "ALL" for the Principal / VP, otherwise the department names this login may change. */
  manageableDepartments: "ALL" | string[];
}

export interface LabPerson { id: string; type: LabPersonType; name: string; department: string; employeeId: string }
export interface PeriodBandDto { start: number; end: number; label: string }
export interface LabScheduleRow extends LabWeekSchedule { free: LabFreeWindow[] }
export interface LabScheduleResponse { bands: PeriodBandDto[]; workingDays: DayOfWeek[]; labs: LabScheduleRow[] }
export interface LabAvailability {
  id: string; name: string; roomCode: string; department: string; shared: boolean; capacity: number | null;
  conflicts: { day: string; time: string; sectionName: string; subjectName: string; facultyName: string }[];
}

export interface LabInput {
  name: string;
  roomCode?: string;
  capacity?: number | null;
  sharedWith: string[];
  staff: { roleKey: string; personType: LabPersonType; personId: string; personName?: string }[];
  notes?: string;
}

const withMethod = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const labsApi = {
  list: (opts: { department?: string; includeInactive?: boolean } = {}) => {
    const q = new URLSearchParams();
    if (opts.department) q.set("department", opts.department);
    if (opts.includeInactive) q.set("includeInactive", "1");
    return call<LabListResponse>(`/api/college/labs${q.size ? `?${q}` : ""}`);
  },
  create: (department: string, input: LabInput) => call<{ lab: Lab }>("/api/college/labs", withMethod("POST", { ...input, department })),
  update: (id: string, patch: Partial<LabInput> & { isActive?: boolean }) => call<{ lab: Lab }>(`/api/college/labs/${id}`, withMethod("PATCH", patch)),
  remove: (id: string) => call<{ ok: true }>(`/api/college/labs/${id}`, { method: "DELETE" }),

  roles: (department: string) => call<{ roles: LabRoleDefinition[]; isDefault: boolean }>(`/api/college/lab-roles?department=${encodeURIComponent(department)}`),
  saveRoles: (department: string, roles: { key?: string; label: string; allows?: string }[]) =>
    call<{ roles: LabRoleDefinition[] }>("/api/college/lab-roles", withMethod("PUT", { department, roles })),

  people: (department: string) => call<{ people: LabPerson[] }>(`/api/college/labs/people?department=${encodeURIComponent(department)}`),

  schedule: (opts: { department?: string; labId?: string; mine?: boolean } = {}) => {
    const q = new URLSearchParams();
    if (opts.mine) q.set("mine", "1");
    if (opts.department) q.set("department", opts.department);
    if (opts.labId) q.set("labId", opts.labId);
    return call<LabScheduleResponse>(`/api/college/labs/schedule${q.size ? `?${q}` : ""}`);
  },
  availability: (sectionId: string, cells: { day: string; period: number }[]) =>
    call<{ labs: LabAvailability[] }>(`/api/college/labs/availability?sectionId=${encodeURIComponent(sectionId)}&cells=${encodeURIComponent(cells.map((c) => `${c.day}:${c.period}`).join(","))}`),
};
