import { semesterOptionLabel, yearOptionLabel } from "@/lib/academic/format";
import { byValue, type FilterLevel } from "./cascade";

// The two filter sets used across screens, so their names and order match: a class (Department -> Course -> Year ->
// Section) and a Mid timetable (Course -> Year -> Semester -> Mid Exam).

export interface ClassLike { id?: string; name: string; department?: string; courseName?: string; year?: number | null; batch?: string }

const year: FilterLevel<{ year?: number | null }> = {
  key: "year", label: "Year", order: byValue,
  value: (c) => String(c.year ?? ""), text: (c) => (c.year ? yearOptionLabel(c.year) : "Year Not Set"),
};

export const classLevels: FilterLevel<ClassLike>[] = [
  { key: "department", label: "Department", value: (c) => c.department ?? "", text: (c) => c.department || "Not Set" },
  { key: "course", label: "Course", value: (c) => c.courseName ?? "", text: (c) => c.courseName || "Not Set" },
  year,
  // One option per class, so the value is its id.
  { key: "section", label: "Section", value: (c) => c.id ?? "", text: (c) => (c.batch ? `${c.name} (${c.batch})` : c.name) },
];

export interface MidPlanLike { id: string; courseKey: string; courseName: string; year: number; semester: number; midNumber: number }

export const midPlanLevels: FilterLevel<MidPlanLike>[] = [
  { key: "course", label: "Course", value: (p) => p.courseKey, text: (p) => p.courseName },
  year as FilterLevel<MidPlanLike>,
  { key: "semester", label: "Semester", order: byValue, value: (p) => String(p.semester), text: (p) => semesterOptionLabel(p.semester) },
  // One plan per course, year, semester and Mid.
  { key: "mid", label: "Mid Exam", value: (p) => p.id, text: (p) => `Mid-${p.midNumber}` },
];
