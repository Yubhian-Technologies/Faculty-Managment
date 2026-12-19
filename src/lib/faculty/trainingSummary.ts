import type { TrainingEntry, TrainingEntryType } from "@/types";
import { dateSortKey, sortLatestFirst } from "@/lib/faculty/latestFirst";

// Counts shown above the FDPs / Workshops / MOOCs / Certifications list on
// Professional Development & Certifications. Pure - the view just renders it -
// so every figure on screen is one tested function away from the stored data.

/** The four types people look for first: listed ahead of the rest (each only when it has entries). */
export const CORE_TRAINING_TYPES: TrainingEntryType[] = ["FDP", "WORKSHOP", "MOOC", "CERTIFICATION"];

export interface TrainingTypeRow {
  type: TrainingEntryType;
  total: number;
  participated: number;
  conducted: number;
}

export interface TrainingSummary {
  total: number;
  /** One row per type that has at least one entry: the core four first (fixed order), then the rest by count. */
  byType: TrainingTypeRow[];
  participated: number;
  conducted: number;
  national: number;
  international: number;
  online: number;
  offline: number;
  hybrid: number;
  withCertificate: number;
  /** Entries with no Certificate uploaded. */
  withoutCertificate: number;
  /** Sum of the saved day-count of date-ranged entries (weeks-based MOOCs/certifications are not days). */
  totalDays: number;
  /** Entries per calendar year of the From Date (legacy year-only entries use that year), newest first. */
  byYear: { year: number; count: number }[];
  /** Entries whose year could not be worked out. */
  noYear: number;
}

/** "YYYY" of an entry: its From Date, else the legacy year-only value. */
export function trainingEntryYear(t: Pick<TrainingEntry, "fromDate" | "year">): number | undefined {
  const m = /^(\d{4})-\d{2}-\d{2}/.exec(t.fromDate ?? "");
  if (m) return Number(m[1]);
  return typeof t.year === "number" && t.year > 1900 ? t.year : undefined;
}

export function summarizeTraining(entries: readonly TrainingEntry[] | undefined): TrainingSummary {
  const list = entries ?? [];
  const rows = new Map<TrainingEntryType, TrainingTypeRow>();
  for (const type of CORE_TRAINING_TYPES) rows.set(type, { type, total: 0, participated: 0, conducted: 0 });

  const years = new Map<number, number>();
  const s: TrainingSummary = {
    total: list.length, byType: [], participated: 0, conducted: 0, national: 0, international: 0,
    online: 0, offline: 0, hybrid: 0, withCertificate: 0, withoutCertificate: 0, totalDays: 0, byYear: [], noYear: 0,
  };

  for (const t of list) {
    const row = rows.get(t.type) ?? { type: t.type, total: 0, participated: 0, conducted: 0 };
    row.total += 1;
    if (t.participatedOrConducted === "PARTICIPATED") { row.participated += 1; s.participated += 1; }
    if (t.participatedOrConducted === "CONDUCTED") { row.conducted += 1; s.conducted += 1; }
    rows.set(t.type, row);

    if (t.nationalInternational === "NATIONAL") s.national += 1;
    if (t.nationalInternational === "INTERNATIONAL") s.international += 1;
    if (t.modeOfTheProgram === "ONLINE") s.online += 1;
    if (t.modeOfTheProgram === "OFFLINE") s.offline += 1;
    if (t.modeOfTheProgram === "HYBRID") s.hybrid += 1;
    if (t.certificateUrl) s.withCertificate += 1; else s.withoutCertificate += 1;
    if (typeof t.duration === "number" && t.duration > 0 && !(t.type === "MOOC" || t.type === "CERTIFICATION")) s.totalDays += t.duration;

    const y = trainingEntryYear(t);
    if (y === undefined) s.noYear += 1;
    else years.set(y, (years.get(y) ?? 0) + 1);
  }

  const core = CORE_TRAINING_TYPES.map((type) => rows.get(type)!).filter((r) => r.total > 0);
  const others = [...rows.values()].filter((r) => !CORE_TRAINING_TYPES.includes(r.type) && r.total > 0).sort((a, b) => b.total - a.total);
  s.byType = [...core, ...others];
  s.byYear = [...years.entries()].map(([year, count]) => ({ year, count })).sort((a, b) => b.year - a.year);
  return s;
}

/**
 * Newest first by From Date, then To Date; a legacy year-only entry by its year. MOOCs / Certifications saved with
 * only a number of weeks have no date, so they follow the dated ones, the most recently added first.
 */
export function sortTrainingLatestFirst<T extends Pick<TrainingEntry, "fromDate" | "toDate" | "year">>(entries: readonly T[]): T[] {
  return sortLatestFirst(entries, (t) => {
    const from = dateSortKey(t.fromDate, t.year);
    return from ? `${from}~${dateSortKey(t.toDate) || from}` : "";
  });
}
