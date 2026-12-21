import type { Firestore } from "firebase-admin/firestore";
import type { ClassAdjustment } from "@/types";
import type { LegInForce } from "./rules";
import { isLabSubjectType } from "@/lib/students/labBatchMode";

// The class adjustments in force (ACCEPTED) on a date - read by lib/timetable/currentPeriod.ts so a faculty
// member's day (Mark Attendance, completion reports, the not-posted sweep) and the attendance write gate follow
// them. One equality query per date; identical reads within 15 s share one result (the write gate passes `fresh`).

const TTL_MS = 15_000;
// A day already over: no adjustment can be added to it any more, so the read is shared for longer (Missed Classes looks back
// a month of days, each of which used to be read again every 15 s).
const PAST_TTL_MS = 5 * 60_000;
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const MAX_KEYS = 200;
const cache = new Map<string, { at: number; value: Promise<LegInForce[]> }>();

export function invalidateClassAdjustmentCache(collegeId?: string): void {
  if (!collegeId) { cache.clear(); return; }
  for (const key of cache.keys()) if (key.startsWith(`${collegeId}|`)) cache.delete(key);
}

async function load(db: Firestore, collegeId: string, date: string): Promise<LegInForce[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("classAdjustments").where("date", "==", date).get();
  const out: LegInForce[] = [];
  for (const d of snap.docs) {
    const a = d.data() as ClassAdjustment;
    if (a.status !== "ACCEPTED") continue;
    for (const leg of a.legs ?? []) out.push({ ...leg, adjustmentId: d.id });
  }
  // A lab handed over stays the giver's lab (their assignment and batch); the taker only marks attendance.
  const subjectIds = [...new Set(out.map((l) => l.fromSubjectId).filter((id) => /^[A-Za-z0-9_-]{1,200}$/.test(id ?? "")))];
  if (subjectIds.length) {
    const subjects = await db.getAll(...subjectIds.map((id) => db.collection("colleges").doc(collegeId).collection("subjects").doc(id)));
    const labs = new Set(subjects.filter((s) => s.exists && isLabSubjectType(s.get("type"))).map((s) => s.id));
    for (const leg of out) if (labs.has(leg.fromSubjectId)) leg.giverLab = true;
  }
  return out;
}

export async function classAdjustmentLegsOn(db: Firestore, collegeId: string, date: string, opts: { fresh?: boolean } = {}): Promise<LegInForce[]> {
  const key = `${collegeId}|${date}`;
  const now = Date.now();
  if (!opts.fresh) {
    const hit = cache.get(key);
    if (hit && now - hit.at < (date < istToday() ? PAST_TTL_MS : TTL_MS)) return hit.value;
  }
  const value = load(db, collegeId, date);
  if (cache.size >= MAX_KEYS) cache.clear();
  cache.set(key, { at: now, value });
  value.catch(() => { if (cache.get(key)?.value === value) cache.delete(key); });
  return value;
}
