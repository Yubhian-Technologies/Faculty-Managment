import { isGivenAway, pickOwnAssignment, type LegInForce } from "@/lib/classAdjustments/rules";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import type { TeachingAssignment, TimetableSlot } from "@/types";

// What a student's class actually is on one date, after "Adjust / Swap a Class" and substitutions (leave or manager
// assigned). Pure; the same reading as the faculty side (lib/classAdjustments/rules.ts, lib/leave/substituteTeaching.ts),
// so the subject a student sees is the one their attendance is recorded under.

export type ClassChangeKind = "SUBSTITUTE" | "ADJUSTED";

/** What a change replaced, as the timetable has it. */
export interface ClassChange {
  kind: ClassChangeKind;
  originalSubjectId: string;
  originalSubjectName: string;
  originalFacultyName: string;
}

export interface Lesson {
  subjectId: string;
  subjectName: string;
  facultyName: string;
  change: ClassChange | null;
}

/** One changed period in the student's "Class Changes" list. */
export interface StudentClassChange {
  key: string;
  date: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  kind: ClassChangeKind;
  code: string;
  subjectName: string;
  faculty: string;
  originalCode: string;
  originalSubjectName: string;
  originalFaculty: string;
  room: string;
  labBatch: string;
}

type Slot = TimetableSlot & { id: string };

export interface SubstituteOnSlot {
  substituteFacultyId: string;
  substituteFacultyName: string;
}

export function lessonFor(input: {
  slot: Slot;
  /** ACCEPTED class-adjustment legs of the date. */
  legs: LegInForce[];
  /** The substitution of this slot on the date, if any. */
  substitute?: SubstituteOnSlot;
  /** Every slot of the section (to see whether the substitute already co-teaches this very period). */
  sectionSlots: Slot[];
  /** The section's CURRENT teaching assignments, by faculty. */
  assignmentsByFaculty: Map<string, TeachingAssignment[]>;
  /** Which of these subjects are labs: a lab period stays as it is, and a theory period never becomes a lab. */
  labSubjectIds?: Set<string>;
}): Lesson {
  const { slot, legs, substitute, sectionSlots, assignmentsByFaculty, labSubjectIds = new Set<string>() } = input;
  const original = { originalSubjectId: slot.subjectId, originalSubjectName: slot.subjectName, originalFacultyName: slot.facultyName ?? "" };
  let lesson: Lesson = { subjectId: slot.subjectId, subjectName: slot.subjectName, facultyName: slot.facultyName ?? "", change: null };

  const leg = legs.find((l) => isGivenAway(slot, [l]));
  if (leg) {
    lesson = { subjectId: leg.toSubjectId, subjectName: leg.toSubjectName, facultyName: leg.toFacultyName, change: { kind: "ADJUSTED", ...original } };
  }
  if (!substitute) return lesson;

  // A substitute covers whoever teaches the period that day (the taker, if it was adjusted). Teaching this section
  // themselves, they take their OWN subject - unless they already co-teach this very period.
  const coTeaches = sectionSlots.some((s) => s.facultyId === substitute.substituteFacultyId
    && s.subjectId === lesson.subjectId && s.day === slot.day && s.periodNumber === slot.periodNumber);
  const keepsSubject = coTeaches || (!leg && (labSubjectIds.has(slot.subjectId) || isOverlaySlot(slot)));
  const own = keepsSubject ? null : pickOwnAssignment((assignmentsByFaculty.get(substitute.substituteFacultyId) ?? []).filter((a) => !labSubjectIds.has(a.subjectId)));
  return {
    subjectId: own?.subjectId ?? lesson.subjectId,
    subjectName: own?.subjectName ?? lesson.subjectName,
    facultyName: substitute.substituteFacultyName,
    change: { kind: "SUBSTITUTE", ...original },
  };
}

/** "A, B" + "B, C" = "A, B, C". */
export function joinNames(a: string, b: string): string {
  return Array.from(new Set([...a.split(", "), ...b.split(", ")].filter(Boolean))).join(", ");
}

/** Faculty of one subject in the same period (a shared lab) show as one entry: the subject once, every name listed. */
export function mergeChanges(rows: StudentClassChange[]): StudentClassChange[] {
  const merged = new Map<string, StudentClassChange>();
  for (const r of rows) {
    const have = merged.get(r.key);
    if (!have) { merged.set(r.key, { ...r }); continue; }
    have.faculty = joinNames(have.faculty, r.faculty);
    have.originalFaculty = joinNames(have.originalFaculty, r.originalFaculty);
    have.labBatch = joinNames(have.labBatch, r.labBatch);
    have.room = have.room || r.room;
  }
  return [...merged.values()].sort((a, b) => a.date.localeCompare(b.date) || a.periodNumber - b.periodNumber);
}
