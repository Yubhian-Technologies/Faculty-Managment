// May a Honors / Minor period sit in these sections? A period clashes when an opted student would be in two classes:
// their section has a regular class in it, or another Honors / Minor class they are also in. Sections whose clock time
// for that period number differs cannot share it either (one faculty teaches one list at one time). Pure.

import type { ProgrammePeriod } from "./rules";

export interface ClashSection { id: string; label: string; studentIds: string[] }

export interface ClashSlot {
  sectionId: string;
  day: string;
  periodNumber: number;
  subjectName: string;
  /** Set on a Honors / Minor slot: its class. */
  classId?: string;
}

export interface Clash { day: string; periodNumber: number; section: string; reason: string }

export function findClashes(input: {
  classId: string;
  periods: ProgrammePeriod[];
  sections: ClashSection[];
  /** Live slots of those sections (overlays left out). */
  slots: ClashSlot[];
  /** "HH:MM-HH:MM" of a period under a section's own timing, or null when it has none. */
  timeOf: (sectionId: string, periodNumber: number) => string | null;
  /** Students of the other Honors / Minor classes seen in `slots`. */
  otherClassStudents: ReadonlyMap<string, ReadonlySet<string>>;
}): Clash[] {
  const out: Clash[] = [];
  for (const p of input.periods) {
    for (const sec of input.sections) {
      const add = (reason: string) => out.push({ day: p.day, periodNumber: p.periodNumber, section: sec.label, reason });
      const time = input.timeOf(sec.id, p.periodNumber);
      if (time === null) { add("No period timings are set."); continue; }
      if (time !== `${p.startTime}-${p.endTime}`) { add(`Period timings differ (${time}).`); continue; }
      for (const s of input.slots) {
        if (s.sectionId !== sec.id || s.day !== p.day || s.periodNumber !== p.periodNumber || s.classId === input.classId) continue;
        if (!s.classId) { add(`Has ${s.subjectName}.`); continue; }
        const others = input.otherClassStudents.get(s.classId);
        if (others && sec.studentIds.some((id) => others.has(id))) add(`Students are also in ${s.subjectName}.`);
      }
    }
  }
  return out;
}

export function clashMessage(clashes: Clash[]): string {
  const first = clashes.slice(0, 3).map((c) => `${c.day} period ${c.periodNumber}, ${c.section}: ${c.reason}`).join(" ");
  return `Unable to use that period. ${first}${clashes.length > 3 ? ` (+${clashes.length - 3} more)` : ""}`;
}
