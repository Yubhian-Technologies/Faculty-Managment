import { semLabel, yearOptionLabel } from "@/lib/academic/format";
import { byValue, cascadeFilters, type FilterLevel } from "@/lib/filters/cascade";
import type { MidReportClass } from "./sectionReportServer";

// The Mid Marks filters: Mid -> Department -> Course -> Year -> Semester -> Section (lib/filters/cascade.ts), over
// the one list of classes with frozen marks, so no filter fetches anything.

export const MID_CLASS_LEVELS: FilterLevel<MidReportClass>[] = [
  // Latest Mid first.
  { key: "mid", label: "Mid Exam", value: (c) => String(c.midNumber), text: (c) => `Mid-${c.midNumber}`, order: (a, b) => Number(b.value) - Number(a.value) },
  { key: "department", label: "Department", value: (c) => c.department, text: (c) => c.department },
  { key: "course", label: "Course", value: (c) => c.courseId, text: (c) => c.courseName || "Course" },
  { key: "year", label: "Year", order: byValue, value: (c) => String(c.year ?? ""), text: (c) => (c.year ? yearOptionLabel(c.year) : "Year Not Set") },
  { key: "semester", label: "Semester", order: byValue, value: (c) => String(c.semester ?? ""), text: (c) => (c.semester ? `Semester ${semLabel(c.semester, c.year)}` : "Semester Not Set") },
  // One option per class, so the value is the class key.
  { key: "section", label: "Section", value: (c) => c.key, text: (c) => c.sectionName + (c.frozen < c.total ? ` (${c.frozen} of ${c.total} subjects frozen)` : "") },
];

/** Every level always has a choice here: the first class shows as soon as the page opens. */
export function classFilters(classes: MidReportClass[], picks: Record<string, string | undefined>) {
  const f = cascadeFilters(classes, MID_CLASS_LEVELS, picks, true);
  return { options: f.options, selected: f.selected, classKey: f.item?.key ?? "" };
}
