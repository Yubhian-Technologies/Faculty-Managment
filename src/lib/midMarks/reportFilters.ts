import { semLabel, yearOptionLabel } from "@/lib/academic/format";
import type { MidReportClass } from "./sectionReportServer";

// The Mid Marks filters: Mid -> Department -> Course -> Year -> Semester -> Section, each level offering only what
// the levels before it hold. Built from the one list of classes with frozen marks, so no filter fetches anything.

export interface ClassPicks { mid?: string; department?: string; course?: string; year?: string; semester?: string; section?: string }
export type ClassLevel = keyof ClassPicks;
export interface FilterOption { value: string; label: string }

const LEVELS: { level: ClassLevel; value: (c: MidReportClass) => string; label: (c: MidReportClass) => string; order: (a: FilterOption, b: FilterOption) => number }[] = [
  // Latest Mid first.
  { level: "mid", value: (c) => String(c.midNumber), label: (c) => `Mid-${c.midNumber}`, order: (a, b) => Number(b.value) - Number(a.value) },
  { level: "department", value: (c) => c.department, label: (c) => c.department, order: byLabel },
  { level: "course", value: (c) => c.courseId, label: (c) => c.courseName || "Course", order: byLabel },
  { level: "year", value: (c) => String(c.year ?? ""), label: (c) => (c.year ? yearOptionLabel(c.year) : "Year Not Set"), order: byValue },
  { level: "semester", value: (c) => String(c.semester ?? ""), label: (c) => (c.semester ? `Semester ${semLabel(c.semester, c.year)}` : "Semester Not Set"), order: byValue },
  // One option per class, so the value is the class key.
  { level: "section", value: (c) => c.key, label: (c) => c.sectionName + (c.frozen < c.total ? ` (${c.frozen} of ${c.total} subjects frozen)` : ""), order: byLabel },
];

function byLabel(a: FilterOption, b: FilterOption) { return a.label.localeCompare(b.label, undefined, { numeric: true }); }
function byValue(a: FilterOption, b: FilterOption) { return Number(a.value) - Number(b.value); }

/** The options and the choice at every level. A pick the levels above no longer offer falls back to the first option. */
export function classFilters(classes: MidReportClass[], picks: ClassPicks) {
  let rest = classes;
  const options = {} as Record<ClassLevel, FilterOption[]>;
  const selected = {} as Record<ClassLevel, string>;
  for (const l of LEVELS) {
    const found = new Map(rest.map((c) => [l.value(c), l.label(c)]));
    options[l.level] = [...found].map(([value, label]) => ({ value, label })).sort(l.order);
    const pick = picks[l.level];
    selected[l.level] = pick !== undefined && found.has(pick) ? pick : options[l.level][0]?.value ?? "";
    rest = rest.filter((c) => l.value(c) === selected[l.level]);
  }
  return { options, selected, classKey: rest[0]?.key ?? "" };
}
