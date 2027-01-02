// Settings of one office unit (Library, Exam Cell, IQAC ...), on Staff > Office Units: who heads it, who decides its
// staff's leave and permissions, its shifts and who works which. Pure rules; server reads are in ./server.ts.
// Stored at colleges/{c}/settings/officeUnitConfig = { units: { [unit name]: OfficeUnitConfig } }.

import { cleanAttendanceTimings, type AttendanceTimings } from "@/lib/attendance/attendanceTimings";

export type OfficeApprover = "UNIT_HEAD" | "PERSON" | "COLLEGE_OFFICE" | "PRINCIPAL";

export const OFFICE_APPROVER_LABELS: Record<OfficeApprover, string> = {
  UNIT_HEAD: "Unit Head",
  PERSON: "A Chosen Staff Member",
  COLLEGE_OFFICE: "College Office",
  PRINCIPAL: "Principal / Vice Principal",
};

/** A unit's work stays in the unit: its head decides unless the settings say otherwise (no head = the usual routing). */
export const DEFAULT_OFFICE_APPROVER: OfficeApprover = "UNIT_HEAD";

/** The modules the Librarian hands out to Library unit staff. */
export const LIBRARY_MODULES = ["books", "loans", "reservations"] as const;
export type LibraryModule = (typeof LIBRARY_MODULES)[number];
export const LIBRARY_MODULE_LABELS: Record<LibraryModule, string> = { books: "Books", loans: "Loans", reservations: "Reservations" };

export const MAX_SHIFTS = 10;
export const MAX_SHIFT_NAME = 40;

/** The shift timetable's columns, Monday first; `key` is Date.getUTCDay() of the date. */
export const ROSTER_DAYS = [
  { key: "1", label: "Mon" }, { key: "2", label: "Tue" }, { key: "3", label: "Wed" }, { key: "4", label: "Thu" },
  { key: "5", label: "Fri" }, { key: "6", label: "Sat" }, { key: "0", label: "Sun" },
] as const;
/** A timetable day on the college's timings, for a person who has a shift on the other days. */
export const COLLEGE_DAY = "college";
/** "YYYY-MM-DD" -> the ROSTER_DAYS key, or "" for anything else. */
export const weekdayKey = (dateKey: string): string => {
  const d = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
  return Number.isNaN(d) ? "" : String(d);
};

export interface OfficeShift extends AttendanceTimings {
  id: string;
  name: string;
  endTime: string;
}

export interface OfficeUnitConfig {
  approver?: OfficeApprover;
  headUid?: string;
  headName?: string;
  shifts?: OfficeShift[];
  /** Staff login -> shift id on every day. Nobody listed = the college's timings. */
  shiftOf?: Record<string, string>;
  /** Timetable: staff login -> weekday key -> shift id (or COLLEGE_DAY), where that day differs from `shiftOf`. */
  weekShiftOf?: Record<string, Record<string, string>>;
  /** approver PERSON: the staff member who decides (the Unit Head can decide too). */
  approverUid?: string;
  approverName?: string;
  /** Library only: staff login -> the modules they may use. Nobody listed = all of them. */
  access?: Record<string, LibraryModule[]>;
}

/** The `approverUnitId` stamped on a request of an office unit (never a Functional Unit's document id). */
export const officeApproverUnitId = (unit: string) => `office:${unit}`;

/** The shift a person works on a date (no date = their every-day shift), or null = the college's timings. */
export const shiftOfPerson = (cfg: OfficeUnitConfig | undefined, uid: string, dateKey?: string): OfficeShift | null => {
  const day = dateKey ? cfg?.weekShiftOf?.[uid]?.[weekdayKey(dateKey)] : undefined;
  if (day === COLLEGE_DAY) return null;
  return cfg?.shifts?.find((s) => s.id === day) ?? cfg?.shifts?.find((s) => s.id === cfg.shiftOf?.[uid]) ?? null;
};

function cleanShifts(raw: unknown): OfficeShift[] {
  if (!Array.isArray(raw) || raw.length > MAX_SHIFTS) throw new Error(`A unit can have at most ${MAX_SHIFTS} shifts.`);
  const seen = new Set<string>();
  return raw.map((item) => {
    const s = (item ?? {}) as { id?: unknown; name?: unknown };
    const name = typeof s.name === "string" ? s.name.trim().replace(/\s+/g, " ").slice(0, MAX_SHIFT_NAME) : "";
    const id = typeof s.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(s.id) ? s.id : "";
    if (!name) throw new Error("Enter a name for every shift.");
    if (!id || seen.has(id) || seen.has(name.toLowerCase())) throw new Error("Each shift needs its own name.");
    seen.add(id).add(name.toLowerCase());
    const timings = cleanAttendanceTimings(item);
    if (!timings.endTime) throw new Error(`Enter the end time of ${name}.`);
    return { id, name, ...timings, endTime: timings.endTime };
  });
}

/** Validates what the settings form sends; throws a readable message. */
export function cleanUnitConfigPatch(raw: { approver?: unknown; approverUid?: unknown; headUid?: unknown; shifts?: unknown; shiftOf?: unknown; weekShiftOf?: unknown; access?: unknown }): {
  approver?: OfficeApprover; approverUid?: string | null; headUid?: string | null; shifts?: OfficeShift[]; shiftOf?: Record<string, string>;
  weekShiftOf?: Record<string, Record<string, string>>; access?: Record<string, LibraryModule[]>;
} {
  const out: ReturnType<typeof cleanUnitConfigPatch> = {};
  if (raw.approver !== undefined) {
    if (typeof raw.approver !== "string" || !(raw.approver in OFFICE_APPROVER_LABELS)) throw new Error("Select who approves leave.");
    out.approver = raw.approver as OfficeApprover;
  }
  if (raw.approverUid !== undefined) out.approverUid = typeof raw.approverUid === "string" && raw.approverUid ? raw.approverUid : null;
  if (raw.weekShiftOf !== undefined) {
    out.weekShiftOf = Object.fromEntries(Object.entries((raw.weekShiftOf ?? {}) as Record<string, unknown>).map(([uid, days]) =>
      [uid, Object.fromEntries(Object.entries((days ?? {}) as Record<string, unknown>)
        .filter((e): e is [string, string] => ROSTER_DAYS.some((d) => d.key === e[0]) && typeof e[1] === "string" && !!e[1]))]));
  }
  if (raw.headUid !== undefined) out.headUid = typeof raw.headUid === "string" && raw.headUid ? raw.headUid : null;
  if (raw.shifts !== undefined) out.shifts = cleanShifts(raw.shifts);
  if (raw.shiftOf !== undefined) {
    const entries = Object.entries((raw.shiftOf ?? {}) as Record<string, unknown>);
    out.shiftOf = Object.fromEntries(entries.filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1]));
  }
  if (raw.access !== undefined) {
    out.access = Object.fromEntries(Object.entries((raw.access ?? {}) as Record<string, unknown>).map(([uid, list]) =>
      [uid, LIBRARY_MODULES.filter((m) => Array.isArray(list) && list.includes(m))]));
  }
  return out;
}

/**
 * Would saving `patch` change who decides the unit's leave or who has its library modules? The Unit Head may; someone
 * standing in for them may not, or the access would outlive the leave.
 */
export function changesWhoHasAccess(current: OfficeUnitConfig | undefined, patch: { approver?: string; approverUid?: string | null; access?: Record<string, LibraryModule[]> }): boolean {
  const flat = (access: Record<string, LibraryModule[]> | undefined) =>
    JSON.stringify(Object.entries(access ?? {}).map(([uid, list]) => [uid, [...list].sort()] as const).sort(([a], [b]) => a.localeCompare(b)));
  return (
    (!!patch.approver && patch.approver !== (current?.approver ?? DEFAULT_OFFICE_APPROVER)) ||
    (patch.approverUid !== undefined && (patch.approverUid || "") !== (current?.approverUid ?? "")) ||
    (patch.access !== undefined && flat(patch.access) !== flat(current?.access))
  );
}
