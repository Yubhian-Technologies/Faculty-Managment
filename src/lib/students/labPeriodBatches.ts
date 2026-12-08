import type { DayOfWeek } from "@/types";
import { labPeriodKey, normalizeBatch } from "./labBatchMode";

// Periods where two (or more) groups of a section's lab students run side by side, so the class in-charge decides
// which batch goes where, per period, the same every week:
//   - two different labs (Physics lab + Chemistry lab in Monday's periods 5-7), or
//   - ONE lab taken by two faculty at once (each takes a batch, and they swap on another day).
// Stored per lab in SectionLabBatchSetting.batchByPeriod (a lab as a whole) or batchByPeriodFaculty (one faculty of a
// shared lab); effectiveLabBatch applies it. Pure helpers here.
//
// A "unit" is what receives a batch: a whole lab (id = subjectId) or, when the lab has 2+ faculty in that period,
// one faculty of it (id = `${subjectId}~${facultyId}`).

export const periodChoiceId = (semester: number | null | undefined, key: string) => (semester == null ? key : `S${semester}|${key}`);

export const UNIT_SEPARATOR = "~";
export const facultyUnitId = (subjectId: string, facultyId: string) => `${subjectId}${UNIT_SEPARATOR}${facultyId}`;
export function splitUnitId(unit: string): { subjectId: string; facultyId?: string } {
  const i = unit.indexOf(UNIT_SEPARATOR);
  return i < 0 ? { subjectId: unit } : { subjectId: unit.slice(0, i), facultyId: unit.slice(i + 1) };
}

export interface LabPeriodUnit {
  /** What the choice is keyed by: the subject id, or `${subjectId}~${facultyId}` for one faculty of a shared lab. */
  unit: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  /** Set only when the lab is shared by several faculty in this period. */
  facultyId?: string;
  facultyName?: string;
  /** True for a faculty of a shared lab: splitting is the class in-charge's option. Blank = one faculty marks the
   *  whole section exactly as before; it is never a missing choice. */
  optional?: boolean;
  batch: string | null;
}

export interface LabPeriod {
  /** Storage key of the period inside a lab's setting (`MON_5`) - the same for every semester. */
  key: string;
  /** What a save addresses: `S2|MON_5` when the period belongs to a semester, else the key. Two semesters can both
   *  have a class on Monday period 5; they are different periods here and never share a batch. */
  id: string;
  /** The semester this period's timetable slots belong to (null = the course-year has no semesters). */
  semester: number | null;
  /** Where that semester stands (set by the server): the running one, one still to start, or a finished one. */
  semesterStatus?: "CURRENT" | "UPCOMING" | "ENDED";
  day: DayOfWeek;
  periodNumber: number;
  /** The groups in this period (2+), each with the batch chosen for it (null = not chosen). */
  labs: LabPeriodUnit[];
}

export interface PeriodLabInfo {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  /** The lab's own setting (Lab Batches > edit): true = batch wise, false = no batch, null / absent = as scheduled.
   *  Only a batch-wise lab can be split between its faculty. */
  batchWise?: boolean | null;
  batchByPeriod?: Record<string, string>;
  batchByPeriodFaculty?: Record<string, Record<string, string>>;
  faculty?: { facultyId: string; facultyName: string }[];
}

const DAY_ORDER: DayOfWeek[] = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];

/** The periods of the section's timetable where 2+ groups run (different labs, or one lab's faculty), in week order. */
export function sideBySideLabPeriods(
  slots: { day: DayOfWeek; periodNumber: number; subjectId: string; facultyId?: string; facultyName?: string; semester?: number | null }[],
  labs: PeriodLabInfo[],
): LabPeriod[] {
  const labById = new Map(labs.map((l) => [l.subjectId, l]));
  // A period is one day + period of ONE semester's timetable: labs of two semesters that happen to sit in the same
  // day and period are not running side by side.
  const byKey = new Map<string, { day: DayOfWeek; periodNumber: number; semester: number | null; bySubject: Map<string, Set<string>>; names: Map<string, string> }>();
  for (const s of slots) {
    if (!labById.has(s.subjectId)) continue;
    const key = labPeriodKey(s.day, s.periodNumber);
    const id = periodChoiceId(s.semester, key);
    const row = byKey.get(id) ?? { day: s.day, periodNumber: s.periodNumber, semester: s.semester ?? null, bySubject: new Map<string, Set<string>>(), names: new Map<string, string>() };
    const faculty = row.bySubject.get(s.subjectId) ?? new Set<string>();
    if (s.facultyId) { faculty.add(s.facultyId); if (s.facultyName) row.names.set(s.facultyId, s.facultyName); }
    row.bySubject.set(s.subjectId, faculty);
    byKey.set(id, row);
  }
  const out: LabPeriod[] = [];
  for (const [id, r] of byKey) {
    const key = labPeriodKey(r.day, r.periodNumber);
    const units: LabPeriodUnit[] = [];
    // Splitting a lab between its faculty is only optional when it is the period's only lab; next to another lab the
    // lab needs a batch like any other, and its faculty may share one.
    const alone = r.bySubject.size === 1;
    for (const [subjectId, facultyIds] of r.bySubject) {
      const l = labById.get(subjectId)!;
      if (facultyIds.size >= 2 && l.batchWise === true) {
        // One lab, several faculty at once: each faculty is its own unit.
        const nameOf = (fid: string) => l.faculty?.find((f) => f.facultyId === fid)?.facultyName ?? r.names.get(fid) ?? "";
        for (const facultyId of facultyIds) {
          units.push({
            unit: facultyUnitId(subjectId, facultyId), subjectId, subjectName: l.subjectName, subjectCode: l.subjectCode,
            facultyId, facultyName: nameOf(facultyId), optional: alone, batch: l.batchByPeriodFaculty?.[key]?.[facultyId] ?? null,
          });
        }
      } else {
        units.push({ unit: subjectId, subjectId, subjectName: l.subjectName, subjectCode: l.subjectCode, batch: l.batchByPeriod?.[key] ?? null });
      }
    }
    if (units.length < 2) continue;
    units.sort((a, b) => a.subjectName.localeCompare(b.subjectName) || (a.facultyName ?? "").localeCompare(b.facultyName ?? ""));
    out.push({ key, id, semester: r.semester, day: r.day, periodNumber: r.periodNumber, labs: units });
  }
  return out.sort((a, b) => (a.semester ?? 0) - (b.semester ?? 0) || DAY_ORDER.indexOf(a.day) - DAY_ORDER.indexOf(b.day) || a.periodNumber - b.periodNumber);
}

/**
 * Checks one save: period id (LabPeriod.id) -> unit id -> batch (blank / null = not chosen). Every key must be a side-by-side
 * period and every unit one of its groups; every batch one of the section's; two groups of one period can't take the
 * same batch. Returns the cleaned choice (canonical batch labels) or an error message.
 */
export function cleanPeriodChoices(
  input: unknown,
  periods: LabPeriod[],
  batches: string[],
): { ok: true; choices: Record<string, Record<string, string | null>> } | { ok: false; error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "Nothing to save." };
  const byKey = new Map(periods.map((p) => [p.id, p]));
  const canonical = new Map(batches.map((b) => [normalizeBatch(b), b]));
  const out: Record<string, Record<string, string | null>> = {};
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    const period = byKey.get(key);
    if (!period) return { ok: false, error: "That period no longer has two labs or two faculty side by side. Reload the page." };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Nothing to save." };
    const unitIds = new Set(period.labs.map((l) => l.unit));
    // Next to another lab, the faculty of one lab work the same lab and may take the same batch; every other pair of
    // groups (two labs, or two faculty of a lab that runs alone in the period) needs different batches.
    const multiLab = new Set(period.labs.map((l) => l.subjectId)).size > 1;
    const seen = new Map<string, string[]>();
    const row: Record<string, string | null> = {};
    for (const [unit, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!unitIds.has(unit)) return { ok: false, error: "That lab does not run in this period. Reload the page." };
      const wanted = typeof value === "string" ? value.trim() : "";
      if (!wanted) { row[unit] = null; continue; }
      const label = canonical.get(normalizeBatch(wanted));
      if (!label) return { ok: false, error: `"${wanted}" is not a batch of this section. Add it under Divide into batches first.` };
      const takenBy = seen.get(normalizeBatch(label)) ?? [];
      const other = takenBy.find((id) => !(multiLab && splitUnitId(id).subjectId === splitUnitId(unit).subjectId));
      if (other) {
        const name = (id: string) => {
          const u = period.labs.find((l) => l.unit === id);
          return u ? (u.facultyName ? `${u.subjectName} (${u.facultyName})` : u.subjectName) : "another lab";
        };
        return { ok: false, error: `${label} can't go to both ${name(other)} and ${name(unit)} in the same period.` };
      }
      seen.set(normalizeBatch(label), [...takenBy, unit]);
      row[unit] = label;
    }
    // Splitting one lab between its faculty is optional, but all-or-none: every faculty of the lab gets a batch, or
    // none does (a half-split would leave the other faculty marking the whole section).
    const facultyUnits = period.labs.filter((l) => l.facultyId);
    for (const subjectId of new Set(facultyUnits.map((l) => l.subjectId))) {
      const mine = facultyUnits.filter((l) => l.subjectId === subjectId);
      if (!mine.some((l) => l.unit in row)) continue;
      const set = mine.filter((l) => !!row[l.unit]).length;
      if (set > 0 && set < mine.length) {
        return { ok: false, error: `Choose a batch for every faculty of ${mine[0].subjectName}, or leave all of them blank.` };
      }
    }
    out[period.id] = row;
  }
  return { ok: true, choices: out };
}
