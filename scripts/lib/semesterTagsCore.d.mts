export function istDay(v: unknown): string;
export function workingSemesterOn(semesters: { semester: number; startDate: unknown; endDate: unknown }[] | undefined, day: string): number | null;
export function planSemesterTags(
  items: { id: string; kind: "assignment" | "slot"; data: Record<string, unknown> }[],
  timingById: Map<string, { semesters?: { semester: number; startDate: unknown; endDate: unknown }[] }>,
  day: string,
): {
  tag: { id: string; kind: "assignment" | "slot"; field: "timetableSemester" | "semester"; semester: number }[];
  skipped: { id: string; kind: "assignment" | "slot"; reason: string }[];
};
