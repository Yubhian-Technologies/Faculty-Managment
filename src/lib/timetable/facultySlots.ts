import type { Firestore } from "firebase-admin/firestore";
import { expireSharedTags } from "@/lib/cache/sharedCache";
import { forgetPeekNamespace, rememberPeek, sharedPeek, storeInBackground } from "@/lib/cache/sharedPeek";
import { allSlots } from "@/lib/students/cacheShapes";
import { markTimetableChanged } from "@/lib/students/sectionWeekStore";
import { reviveTimestamps } from "@/lib/students/sectionCore";
import type { TimetableSlot } from "@/types";

// Every timetable slot one faculty member holds (all days, all semesters) - what GET teaching-assignments reads for a person's
// Teaching Load / week on every call (the faculty home, Teaching Load, HOD / Principal faculty pages, the resume, the editors).
// Nothing here is per caller: the list belongs to the faculty member, so every viewer of that person shares it.
//
// Kept for 10 minutes for the whole fleet (Runtime Cache, through `sharedPeek` / `storeInBackground`, as `sectionCore`): a miss, an
// error, a timeout, an open breaker or a malformed entry reads Firestore as before. Freshness: EVERY code path that writes `timetableSlots`
// calls `expireFacultySlots` after its write (publish, assignment create / delete, replace faculty, slot edits / pin / unpin, reset,
// counselling and CRT sync, section delete, subject rename, faculty name change, managed-branch migration), so a change shows at once on
// that instance and in the shared cache; `facultySlotsWriters.inventory.test.ts` fails on a file naming the collection that is not
// classified. Only scripts run outside the app wait for the TTL (10 minutes; was 60 s until every writer expired it); another instance's 10-second memo may lag a clear by up to 10 s. `fresh: true` never reads or writes the cache.

export const FACULTY_SLOTS_TTL_MS = 10 * 60_000;
export const facultySlotsKey = (collegeId: string, facultyId: string): string => `facultySlots|${collegeId}|${facultyId}`;
export const facultySlotsTag = (collegeId: string): string => `facultySlots:${collegeId}`;

export type FacultySlot = TimetableSlot & { id: string };

async function readLive(db: Firestore, collegeId: string, facultyId: string): Promise<FacultySlot[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("timetableSlots").where("facultyId", "==", facultyId).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as FacultySlot);
}

/** Every element is a well-formed slot of THIS faculty member (an entry for another person, or an older shape, is not used). */
const usable = (facultyId: string) => (value: unknown): boolean =>
  allSlots(value) && (value as { facultyId?: string }[]).every((s) => s.facultyId === facultyId);

const loads = new Map<string, Promise<FacultySlot[]>>();

export async function loadFacultySlots(db: Firestore, collegeId: string, facultyId: string, opts: { fresh?: boolean } = {}): Promise<FacultySlot[]> {
  // "|" joins the ids in the key: an id that has one could read as another pair - read live. No faculty id: the same query as ever.
  if (opts.fresh || !facultyId || collegeId.includes("|") || facultyId.includes("|")) return readLive(db, collegeId, facultyId);
  const key = facultySlotsKey(collegeId, facultyId);
  const hit = await sharedPeek<FacultySlot[]>(key, { accept: usable(facultyId) });
  if (hit) return reviveTimestamps(hit);
  let load = loads.get(key);
  if (!load) {
    const started: Promise<FacultySlot[]> = (async () => {
      const value = await readLive(db, collegeId, facultyId);
      rememberPeek(key, value);
      storeInBackground(key, value, FACULTY_SLOTS_TTL_MS, [facultySlotsTag(collegeId)]);
      return value;
    })();
    load = started;
    loads.set(key, started);
    const forget = () => { if (loads.get(key) === started) loads.delete(key); };
    started.then(forget, forget);
  }
  return reviveTimestamps(await load);
}

/** A writer has changed slots: drop this instance's copies, expire the shared ones and mark the stored section weeks out of date. Never throws, safe without awaiting. */
export function expireFacultySlots(collegeId: string): void {
  markTimetableChanged(collegeId);
  try {
    forgetPeekNamespace("facultySlots");
    loads.clear();
    expireSharedTags([facultySlotsTag(collegeId)]);
  } catch { /* the entry expires by itself within its TTL */ }
}
