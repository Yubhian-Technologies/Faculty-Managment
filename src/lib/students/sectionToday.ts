import { reviveTimestamps, type CoreSlot } from "@/lib/students/sectionCore";
import { peekMemo, sharedPeek, storeInBackground, type StoreOutcome } from "@/lib/cache/sharedPeek";
import { allLabModeEntries, allSlots, allStrings, isCourseShape, isStringMap, isTimingShape } from "@/lib/students/cacheShapes";
import type { LabBatchMode, LabBatchModes } from "@/lib/students/labBatchMode";
import type { Course, CourseYearTiming, Section } from "@/types";

// What GET student/me/today reads for a section on one weekday, kept for the whole fleet for 60 seconds so the students of a
// section do not each repeat it (about 25 documents a request). It is exactly what the route's own narrow reads return - course,
// effective timing, the college's academic year, the day's slots, the lab-batch settings of the live periods, the short codes of
// the subjects shown - and it is written from those results, never from extra reads: the first request of a section still
// reads exactly what it always did, and writes this entry afterwards.
//
// Not in it, and per request: the student, the lab-batch filter, password check, substitutions, `activeSlotsOn` (mid-scope windows,
// CRT activeFrom / activeTo) and the academic-year / semester filters - they run on the entry's slots on every request.
//
// Staleness: nothing expires it; a timetable, subject, timing or lab-batch change shows within 60 s plus this instance's own
// 10 s copy of a peek (about 70 s) - the same window as `sectionCore`.
// Validity: version, college, section, weekday and the section's course / year must match; an entry is also unusable for a request
// that needs a lab setting or a short code it never looked up (the entry holds only what its first request needed).

export const SECTION_TODAY_TTL_MS = 60_000;
export const sectionTodayKey = (collegeId: string, sectionId: string, day: string): string => `sectionToday|${collegeId}|${sectionId}|${day}`;
export const sectionTodayTag = (collegeId: string): string => `sectionToday:${collegeId}`;
const SHAPE_VERSION = 1;

export interface SectionToday {
  v: typeof SHAPE_VERSION;
  collegeId: string;
  sectionId: string;
  day: string;
  courseId: string;
  year: number;
  course: (Course & { id: string }) | null;
  timing: CourseYearTiming | null;
  academicYear: string;
  /** The section's slots of this weekday as the query returned them (every semester and academic year: the filters run per request). */
  slots: CoreSlot[];
  /** `${sectionId}_${subjectId}` -> mode, for the settings that exist among the subjects looked up. */
  labModes: [string, LabBatchMode][];
  /** The subject ids whose lab setting was looked up (a subject with no setting is simply absent from `labModes`). */
  labChecked: string[];
  /** subjectId -> short code (or code, or "") for the subjects looked up. */
  shortCodes: Record<string, string>;
}

type SectionRef = Pick<Section, "courseId" | "year"> & { id: string };

export function usableToday(v: unknown, collegeId: string, section: SectionRef, day: string): v is SectionToday {
  const e = v as Partial<SectionToday> | null;
  return !!e && typeof e === "object" && e.v === SHAPE_VERSION && e.collegeId === collegeId && e.sectionId === section.id && e.day === day
    && e.courseId === section.courseId && e.year === section.year && typeof e.academicYear === "string"
    && isCourseShape(e.course) && isTimingShape(e.timing)
    && allSlots(e.slots) && allLabModeEntries(e.labModes) && allStrings(e.labChecked) && isStringMap(e.shortCodes);
}

const cacheable = (collegeId: string, sectionId: string) => !collegeId.includes("|") && !sectionId.includes("|");

/** A usable entry already in this instance's memory (no lookup at all), as an unrevived reference - or null. */
export function peekSectionTodayMemo(collegeId: string, section: SectionRef, day: string): boolean {
  if (!cacheable(collegeId, section.id)) return false;
  const hit = peekMemo<SectionToday>(sectionTodayKey(collegeId, section.id, day));
  return !!hit && usableToday(hit, collegeId, section, day);
}

/**
 * The entry for this section and weekday - a function that hands it out as its own copy with Timestamps revived (so a caller that
 * ends up using something else pays nothing) - or null: miss, expired, unusable, cache error / timeout / open breaker. Never reads Firestore.
 */
export async function peekSectionTodayLazy(collegeId: string, section: SectionRef, day: string): Promise<(() => SectionToday) | null> {
  if (!cacheable(collegeId, section.id)) return null;
  const hit = await sharedPeek<SectionToday>(sectionTodayKey(collegeId, section.id, day), { accept: (v) => usableToday(v, collegeId, section, day) });
  return hit ? () => reviveTimestamps(hit) : null;
}

export async function peekSectionToday(collegeId: string, section: SectionRef, day: string): Promise<SectionToday | null> {
  const lazy = await peekSectionTodayLazy(collegeId, section, day);
  return lazy ? lazy() : null;
}

export interface SectionTodayInput {
  collegeId: string; section: SectionRef; day: string;
  course: SectionToday["course"]; timing: SectionToday["timing"]; academicYear: string;
  slots: CoreSlot[]; labModes: LabBatchModes; labChecked: string[]; shortCodes: Map<string, string>;
}

/** Writes what a miss just read, in the background (size-guarded, never awaited, never throws, never reads Firestore). */
export function storeSectionToday(i: SectionTodayInput): StoreOutcome | "skipped-uncacheable" {
  if (!cacheable(i.collegeId, i.section.id)) return "skipped-uncacheable";
  const entry: SectionToday = {
    v: SHAPE_VERSION, collegeId: i.collegeId, sectionId: i.section.id, day: i.day, courseId: i.section.courseId, year: i.section.year,
    course: i.course, timing: i.timing, academicYear: i.academicYear, slots: i.slots,
    labModes: [...i.labModes.entries()], labChecked: [...new Set(i.labChecked)], shortCodes: Object.fromEntries(i.shortCodes),
  };
  return storeInBackground(sectionTodayKey(i.collegeId, i.section.id, i.day), entry, SECTION_TODAY_TTL_MS, [sectionTodayTag(i.collegeId)]);
}
