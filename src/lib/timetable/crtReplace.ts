import type { Firestore } from "firebase-admin/firestore";
import type { CellSlot } from "@/lib/timetable/overlay";

// The CRT slots of a college that replace a subject, for reads that only hold one faculty's slots (and so can't see the
// CRT slot sitting in the same cell). One single-field query, kept 30 s: the not-posted sweep asks once per faculty.
const TTL_MS = 30_000;
let cache = new WeakMap<Firestore, Map<string, { at: number; value: CellSlot[] }>>();

export const forgetCrtReplacers = () => { cache = new WeakMap(); };

export async function loadCrtReplacers(db: Firestore, collegeId: string): Promise<CellSlot[]> {
  const byCollege = cache.get(db) ?? new Map<string, { at: number; value: CellSlot[] }>();
  cache.set(db, byCollege);
  const hit = byCollege.get(collegeId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  try {
    const snap = await db.collection("colleges").doc(collegeId).collection("timetableSlots").where("replacesInTimetable", "==", true).get();
    const value = snap.docs.map((d) => d.data() as CellSlot);
    byCollege.set(collegeId, { at: Date.now(), value });
    return value;
  } catch (err) {
    // If it can't be read, the subject stays on the timetable.
    console.error("[crt-replacers]", err);
    return [];
  }
}
