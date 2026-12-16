import type { Firestore } from "firebase-admin/firestore";
import { FieldPath, Timestamp } from "firebase-admin/firestore";
import { rememberPeek, sharedPeek, storeInBackground } from "@/lib/cache/sharedPeek";
import { allLabSettings, allSlots, allSubjects, isCourseShape, isTimingShape } from "@/lib/students/cacheShapes";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { labBatchModeOf, type LabBatchModes } from "@/lib/students/labBatchMode";
import type { Course, CourseYearTiming, Section, SectionLabBatchSetting, Subject, TimetableSlot } from "@/types";

// The part of a student's timetable views that depends on the SECTION, not on the student: the same documents for every
// student of the section, read by GET student/me/today and GET student/me/timetable on every request until now
// (about 20 documents for `today`, 40+ for `timetable` before the per-instance copy of the second route).
//
//   course, effective timing (own row or inherited), the college's academic year, every timetable slot of the section
//   (all days, all semesters), the course's subjects, the section's lab-batch settings.
//
// Kept for 60 seconds for the whole fleet (Vercel Runtime Cache, through `sharedPeek` / `storeInBackground`: a lookup that never
// loads, one live load per instance at a time, a background guarded write); off Vercel it is read live and remembered by the instance for 10 s. NOTHING here belongs to a student: the student record, lab-batch filtering, password check,
// elective enrolments, substitutions, mid-scope windows and CRT date filtering stay with the routes and are read per request.
//
// Freshness: no writer expires it. A published timetable, a subject / course / semester-date edit or a lab-batch change
// reaches students within the TTL plus this instance's own 10-second memo (`sharedPeek`) - up to about 70 seconds.
// `student/me/timetable` already lived with a 60-second per-instance copy of the same data, so this is the same contract
// made fleet-wide; a single tag (`sectionCoreTag`) is in place for a later `expireSharedTags` from the writers.
//
// Runtime Cache values are JSON: a Timestamp comes back as { _seconds, _nanoseconds }, which the semester rules
// (lib/college/semester.ts `toJsDate`) do not read - they would see no dates at all and resolve every semester as ended.
// Every result therefore goes through `reviveTimestamps`, which also hands each request its own copy to work on.

export const SECTION_CORE_TTL_MS = 60_000;
export const sectionCoreKey = (collegeId: string, sectionId: string): string => `sectionCore|${collegeId}|${sectionId}`;
export const sectionCoreTag = (collegeId: string): string => `sectionCore:${collegeId}`;
const SHAPE_VERSION = 1;

export type CoreSlot = TimetableSlot & { id: string };
export type CoreSubject = Subject & { id: string };
export type CoreLabSetting = Partial<SectionLabBatchSetting> & { id: string };

export interface SectionCore {
  v: typeof SHAPE_VERSION;
  /** The section's own course and year when read: an entry that no longer matches the section is not used. */
  courseId: string;
  year: number;
  course: (Course & { id: string }) | null;
  timing: CourseYearTiming | null;
  academicYear: string;
  slots: CoreSlot[];
  subjects: CoreSubject[];
  labSettings: CoreLabSetting[];
}

/** Every `{ _seconds, _nanoseconds }` pair (a Timestamp that went through JSON) turned back into a Timestamp. A copy: the input is never changed. */
export function reviveTimestamps<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reviveTimestamps) as unknown as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o);
    if (keys.length === 2 && typeof o._seconds === "number" && typeof o._nanoseconds === "number") {
      return new Timestamp(o._seconds, o._nanoseconds) as unknown as T;
    }
    const out: Record<string, unknown> = {};
    for (const k of keys) out[k] = reviveTimestamps(o[k]);
    return out as T;
  }
  return value;
}

type SectionRef = Pick<Section, "courseId" | "year"> & { id: string };

async function readLive(db: Firestore, collegeId: string, section: SectionRef): Promise<SectionCore> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const [courseSnap, timing, academicYear, slotsSnap, subjectsSnap, labSnap] = await Promise.all([
    collegeRef.collection("courses").doc(section.courseId).get(),
    loadEffectiveTiming(db, collegeId, section.courseId, section.year),
    resolveCollegeAcademicYear(db, collegeId),
    collegeRef.collection("timetableSlots").where("sectionId", "==", section.id).get(),
    collegeRef.collection("subjects").where("courseId", "==", section.courseId).get(),
    // By document id, not by a `sectionId` field: the id is always `${sectionId}_${subjectId}` (labBatchSettingId), while a document saved
    // before the field existed would not carry it. A section id never contains "_", so the prefix names this section only - and a
    // document that does carry another sectionId is dropped below.
    collegeRef.collection("sectionLabBatchSettings").where(FieldPath.documentId(), ">=", `${section.id}_`).where(FieldPath.documentId(), "<", `${section.id}_\uf8ff`).get(),
  ]);
  return {
    v: SHAPE_VERSION,
    courseId: section.courseId,
    year: section.year,
    course: courseSnap.exists ? ({ id: courseSnap.id, ...courseSnap.data() } as Course & { id: string }) : null,
    timing: (timing as CourseYearTiming | null) ?? null,
    academicYear,
    slots: slotsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as CoreSlot),
    subjects: subjectsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as CoreSubject),
    labSettings: labSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as CoreLabSetting)
      .filter((d) => d.id.length > section.id.length + 1 && (d.sectionId === undefined || d.sectionId === section.id)),
  };
}

/** The entry is for this very section (course and year as the section has them now) and every element the routes read is well formed. */
function usable(core: unknown, section: SectionRef): core is SectionCore {
  const c = core as Partial<SectionCore> | null;
  return !!c && typeof c === "object" && c.v === SHAPE_VERSION && c.courseId === section.courseId && c.year === section.year
    && typeof c.academicYear === "string" && isCourseShape(c.course) && isTimingShape(c.timing)
    && allSlots(c.slots) && allSubjects(c.subjects) && allLabSettings(c.labSettings);
}

const loads = new Map<string, Promise<SectionCore>>();

/**
 * The section's shared data, read at most once per minute for the whole fleet. A cache that fails, times out or hands back something
 * unusable (an older shape, another course / year, a malformed element) is skipped and the data is read as before - and the
 * fresh read replaces what was stored. Concurrent callers of one instance share one live read.
 */
export async function loadSectionCore(db: Firestore, collegeId: string, section: SectionRef): Promise<SectionCore> {
  // The key joins the two ids with "|": ids are generated without it, but one that had it could read as another pair - read live.
  if (collegeId.includes("|") || section.id.includes("|")) return readLive(db, collegeId, section);
  const key = sectionCoreKey(collegeId, section.id);
  const hit = await sharedPeek<SectionCore>(key, { accept: (v) => usable(v, section) });
  if (hit) return reviveTimestamps(hit);
  let load = loads.get(key);
  if (!load) {
    const started: Promise<SectionCore> = (async () => {
      const value = await readLive(db, collegeId, section);
      rememberPeek(key, value); // this instance keeps what it just read for 10 s, whatever the shared cache does
      storeInBackground(key, value, SECTION_CORE_TTL_MS, [sectionCoreTag(collegeId)]);
      return value;
    })();
    load = started;
    loads.set(key, started);
    const forget = () => { if (loads.get(key) === started) loads.delete(key); };
    started.then(forget, forget);
  }
  return reviveTimestamps(await load);
}

/** The section's lab-batch settings as the modes `effectiveLabBatch` reads (keyed by `${sectionId}_${subjectId}`). */
export function labModesOf(core: Pick<SectionCore, "labSettings">): LabBatchModes {
  return new Map(core.labSettings.map((d) => [d.id, labBatchModeOf({
    batchWise: d.batchWise as boolean, batchByFaculty: d.batchByFaculty, batchByPeriod: d.batchByPeriod, batchByPeriodFaculty: d.batchByPeriodFaculty,
  })]));
}

/**
 * A look only - nothing is loaded, nothing stored, no Firestore read - for a caller (student/me/today) that reads less than a whole
 * section by itself and must not pay for loading it all on a miss. Returns a function that hands out the entry as its own copy with
 * Timestamps revived (so a caller that does not end up using it pays nothing), or null for a miss, expiry, an unusable entry, a
 * cache error, timeout or open breaker, and off Vercel.
 */
export async function peekSectionCoreLazy(collegeId: string, section: SectionRef): Promise<(() => SectionCore) | null> {
  if (collegeId.includes("|") || section.id.includes("|")) return null;
  const hit = await sharedPeek<SectionCore>(sectionCoreKey(collegeId, section.id), { accept: (v) => usable(v, section) });
  return hit ? () => reviveTimestamps(hit) : null;
}

export async function peekSectionCore(collegeId: string, section: SectionRef): Promise<SectionCore | null> {
  const lazy = await peekSectionCoreLazy(collegeId, section);
  return lazy ? lazy() : null;
}
