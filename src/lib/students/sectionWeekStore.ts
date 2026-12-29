import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { after } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { getInChunks } from "@/lib/firestore/inQuery";
import type { TimetableSlot } from "@/types";

// A section's whole timetable (every slot, as stored) kept in ONE document, so a student view reads 2 documents
// instead of one per period. `timetableSlots` stays the real data; this is only a copy for DISPLAY - a save or a
// write gate must keep reading the slots themselves.
//
//   colleges/{c}/readModels/timetableVersion         { version }
//   colleges/{c}/readModels/sectionWeek_{sectionId}  { slots, builtAtVersion, computedAt }
//
// `version` goes up on every timetable change (`markTimetableChanged`, called by `expireFacultySlots`, which every
// code path that writes a slot already calls). A copy is used only while its `builtAtVersion` equals it; otherwise the
// next view reads the slots again and saves a new copy. The version is read BEFORE the slots, so a change made while a
// copy is being built leaves that copy out of date rather than saved as current. MAX_AGE_MS covers scripts that edit
// slots outside the app and a version bump that failed. Server only (admin SDK): no rule or index.

export const SECTION_WEEK_MAX_AGE_MS = 60 * 60_000;

type Slot = TimetableSlot & { id: string };

const readModels = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("readModels");

async function readSlots(db: Firestore, collegeId: string, sectionId: string): Promise<Slot[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("timetableSlots").where("sectionId", "==", sectionId).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Slot);
}

/** The copy's slots, or null when it is missing, malformed, out of date or too old. */
function currentSlots(data: unknown, version: number): Slot[] | null {
  const copy = data as { slots?: Slot[]; builtAtVersion?: number; computedAt?: number } | undefined;
  return copy && Array.isArray(copy.slots) && copy.builtAtVersion === version
    && typeof copy.computedAt === "number" && Date.now() - copy.computedAt < SECTION_WEEK_MAX_AGE_MS
    ? copy.slots : null;
}

/** Every slot of the section, from the stored copy when it is current. Any problem with the copy reads the slots. */
export async function loadSectionSlots(db: Firestore, collegeId: string, sectionId: string): Promise<Slot[]> {
  let version: number;
  let ref: FirebaseFirestore.DocumentReference;
  try {
    const models = readModels(db, collegeId);
    ref = models.doc(`sectionWeek_${sectionId}`);
    const [versionSnap, copySnap] = await db.getAll(models.doc("timetableVersion"), ref);
    version = (versionSnap.data() as { version?: number } | undefined)?.version ?? 0;
    const stored = currentSlots(copySnap.data(), version);
    if (stored) return stored;
  } catch (err) {
    console.error("[sectionWeek] stored copy unavailable", err);
    return readSlots(db, collegeId, sectionId);
  }
  const slots = await readSlots(db, collegeId, sectionId);
  try {
    await ref.set({ slots, builtAtVersion: version, computedAt: Date.now() });
  } catch (err) {
    console.error("[sectionWeek] store", err); // served all the same; the next view tries again
  }
  return slots;
}

/** `loadSectionSlots` for many sections: one read per section plus the version; only the sections without a current copy
 *  have their slots read. Every id asked for is in the result (an empty list when it has no slots). */
export async function loadManySectionSlots(db: Firestore, collegeId: string, sectionIds: string[]): Promise<Map<string, Slot[]>> {
  const ids = Array.from(new Set(sectionIds));
  const out = new Map<string, Slot[]>();
  if (ids.length === 0) return out;
  const models = readModels(db, collegeId);
  let version: number | null = null; // null = the copies could not be read, so none is saved either
  try {
    const [versionSnap, ...copies] = await db.getAll(models.doc("timetableVersion"), ...ids.map((id) => models.doc(`sectionWeek_${id}`)));
    const current = (versionSnap.data() as { version?: number } | undefined)?.version ?? 0;
    copies.forEach((snap, i) => {
      const slots = currentSlots(snap.data(), current);
      if (slots) out.set(ids[i], slots);
    });
    version = current;
  } catch (err) {
    console.error("[sectionWeek] stored copies unavailable", err);
  }
  const missing = ids.filter((id) => !out.has(id));
  if (missing.length === 0) return out;
  const docs = await getInChunks(missing, (chunk) =>
    db.collection("colleges").doc(collegeId).collection("timetableSlots").where("sectionId", "in", chunk));
  for (const id of missing) out.set(id, []);
  for (const d of docs) {
    const slot = { id: d.id, ...d.data() } as Slot;
    out.get(slot.sectionId)?.push(slot);
  }
  if (version !== null) {
    const builtAtVersion = version;
    await Promise.all(missing.map((id) =>
      models.doc(`sectionWeek_${id}`).set({ slots: out.get(id), builtAtVersion, computedAt: Date.now() })
        .catch((err: unknown) => console.error("[sectionWeek] store", err))));
  }
  return out;
}

/** A timetable changed: every stored section copy of the college is out of date. Never throws; safe without awaiting. */
export function markTimetableChanged(collegeId: string): void {
  try {
    const write = readModels(getAdminDb(), collegeId).doc("timetableVersion")
      .set({ version: FieldValue.increment(1) }, { merge: true })
      .then(() => undefined, (err) => console.error("[sectionWeek] version", err));
    // Keeps the function alive until the write lands, when there is a request to hang it on (not in a script or test).
    try { after(write); } catch { /* the write is already started */ }
  } catch (err) {
    console.error("[sectionWeek] version", err); // the copies expire by age
  }
}
