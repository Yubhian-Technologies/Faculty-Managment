import type { SuspendedMode } from "./suspendedDay";

// Who is picked on the Class Work Suspended screen: one choice for a person, a department or everyone.

export type Picks = Record<string, SuspendedMode>;

/** The one rule a group shares; null = none of them picked; "MIXED" = they differ. */
export function groupModeOf(picks: Picks, uids: string[]): SuspendedMode | "MIXED" | null {
  const modes = new Set(uids.map((uid) => picks[uid] ?? null));
  return modes.size > 1 ? "MIXED" : ([...modes][0] ?? null);
}

/** Gives these people the rule, or takes them off (null). Everyone else keeps theirs. */
export function setModes(picks: Picks, uids: string[], mode: SuspendedMode | null): Picks {
  const next = { ...picks };
  for (const uid of uids) {
    if (mode) next[uid] = mode; else delete next[uid];
  }
  return next;
}

export function countModes(picks: Picks, uids: string[]): { must: number; may: number; none: number } {
  const must = uids.filter((uid) => picks[uid] === "MUST").length;
  const may = uids.filter((uid) => picks[uid] === "MAY").length;
  return { must, may, none: uids.length - must - may };
}

/** Departments and office units by name, those without one last. */
export function groupByDepartment<T extends { department: string }>(people: T[]): { department: string; people: T[] }[] {
  const byName = new Map<string, T[]>();
  for (const p of people) {
    const name = p.department || "No Department";
    byName.set(name, [...(byName.get(name) ?? []), p]);
  }
  return [...byName]
    .map(([department, list]) => ({ department, people: list }))
    .sort((a, b) => Number(a.department === "No Department") - Number(b.department === "No Department") || a.department.localeCompare(b.department));
}
