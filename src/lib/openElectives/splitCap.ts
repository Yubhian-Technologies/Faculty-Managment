// A timetable cell may hold at most two subjects, except: a non-teaching subject splits freely with anything, and
// elective subjects (Open / Professional, category OEC / PEC) split freely with each other - one section's students
// each sit in a different subject of the group in the same period.
// ponytail: category-based, so an OEC and a PEC subject may share a cell; tighten with group ids if that bites.

import { electiveKindOf } from "@/lib/openElectives/groupRules";

export interface CapSubject { type?: string; category?: string }

export const isElectiveCategory = (c: string | undefined): boolean => electiveKindOf(c) !== null;

/** True when the two-subject cap does not apply to `incoming` joining a cell that already holds `existing`. */
export function splitCapLifted(incoming: CapSubject, existing: CapSubject[]): boolean {
  if (incoming.type === "NON_TEACHING" || existing.some((e) => e.type === "NON_TEACHING")) return true;
  return isElectiveCategory(incoming.category) && existing.every((e) => isElectiveCategory(e.category));
}
