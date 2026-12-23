import type { TrainingEntry } from "@/types";

export type EventSource = "PROFILE" | "REQUEST" | "BOTH";

export interface EventRow {
  key: string;
  /** Same for every copy of one event (co-conductors share the entry id), so an event is counted once per department. */
  eventKey: string;
  source: EventSource;
  facultyId: string;
  facultyName: string;
  employeeId: string;
  department: string;
  entry: TrainingEntry;
  requestId?: string;
  eventType?: "INTERNAL" | "EXTERNAL";
  requestStatus?: string;
}

/** What the API sends: a row with its export cells, and the counts. */
export interface DirectoryRow {
  key: string;
  /** Same for every copy of one event (a co-conducted event is on several profiles). */
  eventKey: string;
  source: EventSource;
  facultyName: string;
  employeeId: string;
  department: string;
  typeLabel: string;
  role: string;
  eventType: string;
  requestStatus: string;
  year: number | null;
  certificateUrl?: string;
  brochureUrl?: string;
  /** In the order of `columns`. */
  cells: string[];
}

export interface CountLine { label: string; count: number }

export interface PersonCount { name: string; employeeId: string; department: string; total: number; byType: CountLine[] }

export interface DepartmentCount { department: string; total: number; people: number; byType: CountLine[] }

export interface DirectoryCounts {
  total: number;
  byType: CountLine[];
  byRole: CountLine[];
  byDepartment: DepartmentCount[];
  byPerson: PersonCount[];
}

export interface DirectoryResponse {
  scope: "COLLEGE" | "DEPARTMENT" | "SELF";
  columns: string[];
  rows: DirectoryRow[];
  counts: DirectoryCounts;
}
