// Settings of one office unit (Library, Exam Cell, IQAC ...), on Staff > Office Units: who heads it, who decides its
// staff's leave and permissions, its shifts and who works which. Pure rules; server reads are in ./server.ts.
// Stored at colleges/{c}/settings/officeUnitConfig = { units: { [unit name]: OfficeUnitConfig } }.

import { cleanAttendanceTimings, type AttendanceTimings } from "@/lib/attendance/attendanceTimings";

export type OfficeApprover = "UNIT_HEAD" | "COLLEGE_OFFICE" | "PRINCIPAL";

export const OFFICE_APPROVER_LABELS: Record<OfficeApprover, string> = {
  UNIT_HEAD: "Unit Head",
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
  /** Staff login -> shift id. Nobody listed = the college's timings. */
  shiftOf?: Record<string, string>;
  /** Library only: staff login -> the modules they may use. Nobody listed = all of them. */
  access?: Record<string, LibraryModule[]>;
}

/** The `approverUnitId` stamped on a request of an office unit (never a Functional Unit's document id). */
export const officeApproverUnitId = (unit: string) => `office:${unit}`;

/** The shift a person works, or null. */
export const shiftOfPerson = (cfg: OfficeUnitConfig | undefined, uid: string): OfficeShift | null =>
  cfg?.shifts?.find((s) => s.id === cfg.shiftOf?.[uid]) ?? null;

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
export function cleanUnitConfigPatch(raw: { approver?: unknown; headUid?: unknown; shifts?: unknown; shiftOf?: unknown; access?: unknown }): {
  approver?: OfficeApprover; headUid?: string | null; shifts?: OfficeShift[]; shiftOf?: Record<string, string>; access?: Record<string, LibraryModule[]>;
} {
  const out: ReturnType<typeof cleanUnitConfigPatch> = {};
  if (raw.approver !== undefined) {
    if (typeof raw.approver !== "string" || !(raw.approver in OFFICE_APPROVER_LABELS)) throw new Error("Select who approves leave.");
    out.approver = raw.approver as OfficeApprover;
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
