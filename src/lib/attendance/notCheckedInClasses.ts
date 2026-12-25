import type { LeaveDayPart } from "@/lib/leave/leaveDayParts";
import { partCovers } from "@/lib/leave/leaveDayParts";

// Teachers Not Checked In (pure): after the college's late cut-off, a teacher of the viewer's classes (class in-charge:
// their sections; HOD: the department's sections) who hasn't checked in today and still has a class to come or running
// - so the class in-charge / HOD can arrange cover (Adjust a Class). The server part is notCheckedInClassesServer.ts.

export interface TeacherPeriod {
  slotId: string;
  periodNumber: number;
  start: string; // "HH:MM"
  end: string;
  subject: string;
  sectionId: string;
  sectionLabel: string;
}

/** The periods still needing the teacher: none once they checked in or on a whole-day leave; a half-day leave takes
 *  its half (a period goes by its start - leaveDayParts.ts); a period already over is left out. */
export function periodsNeedingCover(input: {
  periods: TeacherPeriod[];
  now: string; // "HH:MM"
  checkedIn: boolean;
  leavePart: LeaveDayPart | null;
}): TeacherPeriod[] {
  if (input.checkedIn || input.leavePart === "FULL") return [];
  return input.periods
    .filter((p) => !!p.end && p.end > input.now && !partCovers(input.leavePart, p.start))
    .sort((a, b) => a.start.localeCompare(b.start) || a.sectionLabel.localeCompare(b.sectionLabel));
}

/** Whether the list applies yet: only after the late cut-off ("HH:MM", e.g. 09:05). */
export const pastCutOff = (now: string, lateAfter: string) => now > lateAfter;
