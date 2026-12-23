import type { Firestore } from "firebase-admin/firestore";
import { getSubstitutionEntries } from "@/lib/leave/periodCoverage";

// A faculty member's OWN periods that a leave substitute holds: while the substitution is in force the class is the
// substitute's to mark, so the person covered is not asked to mark it, can't post it, and it is not counted against
// them. Only substitutions of this person's leave / office adjustment count - never a colleague's slot that shares the
// placement, and never a period they cover themselves.

type Entry = Awaited<ReturnType<typeof getSubstitutionEntries>>[number];
export interface HeldSlot { id: string; sectionId?: string; day?: string; periodNumber?: number; subjectId?: string }

// A class taken over through "Adjust a Class" is a virtual slot `<slotId>__adj_<id>`: the leave names the real one.
const stored = (id: string) => id.split("__adj_")[0];
// A republished timetable gives the slot a new id: the same section, day, period and subject is the same class.
const samePlace = (e: Entry, s: HeldSlot) =>
  !!s.sectionId && e.sectionId === s.sectionId && e.day === s.day && e.periodNumber === s.periodNumber && e.subjectId === s.subjectId;
const entryFor = (entries: Entry[], dateISO: string, facultyId: string, s: HeldSlot) =>
  entries.filter((e) => e.date === dateISO && e.substituteFacultyId !== facultyId && (e.timetableSlotId === stored(s.id) || samePlace(e, s)));

/** Slot id -> the substitute's name, for the person's periods of `dateISO` that a substitute holds. */
export function matchHeld(entries: Entry[], person: { facultyId: string; uid?: string }, dateISO: string, slots: HeldSlot[]): Map<string, string> {
  const held = new Map<string, string>();
  for (const s of slots) {
    const mine = entryFor(entries, dateISO, person.facultyId, s).find((e) => e.requesterUid === person.uid || e.requesterUid === person.facultyId);
    if (mine) held.set(s.id, mine.substituteFacultyName);
  }
  return held;
}

/** `matchHeld` for one person and one date. A failed read holds nothing. */
export async function periodsHeldBySubstitute(
  db: Firestore, collegeId: string, facultyId: string, dateISO: string, slots: HeldSlot[], opts: { fresh?: boolean } = {},
): Promise<Map<string, string>> {
  if (slots.length === 0) return new Map();
  try {
    const entries = await getSubstitutionEntries(db, collegeId, [dateISO], opts);
    // The person's login is read only when one of their periods has a substitute at all.
    if (!slots.some((s) => entryFor(entries, dateISO, facultyId, s).length > 0)) return new Map();
    const member = await db.collection("colleges").doc(collegeId).collection("facultyMembers").doc(facultyId).get();
    return matchHeld(entries, { facultyId, uid: member.get("userUid") as string | undefined }, dateISO, slots);
  } catch (err) {
    console.warn("[heldBySubstitute]", err);
    return new Map();
  }
}
