/**
 * Which periods a faculty member's own timetable sheet shows - ONE rule for the current week, the upcoming and the
 * past sheets, the on-screen view and the downloads, so they can never disagree.
 *
 * The timetable is where a person checks the periods they must attend, so EVERY period they are timetabled for is
 * shown: Counselling, Library, Sports and other subjects marked "not in teaching load", and CRT periods whether or
 * not they were asked to appear in the person's Teaching Assignments. "Not in teaching load" only keeps a period out
 * of the Teaching Load numbers, the Teaching Assignments list and the resume - never off the timetable.
 * Only substitute / adjustment rows are left out of the base sheets.
 */
export interface SlotLike {
  id: string;
  assignmentId?: string;
  kind?: string;
}
export interface AssignmentLike {
  id?: string;
  crt?: boolean;
  isNonTeachingLoad?: boolean;
  excludeFromResume?: boolean;
}

/** True when the slot belongs on the person's own timetable sheet. */
export function showsOnFacultyTimetable(slot: SlotLike, _assignmentById?: Map<string, AssignmentLike>): boolean {
  return !slot.id.startsWith("substitute_");
}
