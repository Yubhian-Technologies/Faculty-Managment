import type { Firestore } from "firebase-admin/firestore";
import { istDateKey, istDayBounds, istMidnightUTC } from "@/lib/attendance/istTime";
import { dateKey } from "./dayCounter";
import { holidayAppliesToFaculty } from "@/lib/college/holidayScope";

// A students-only holiday (e.g. a study holiday) doesn't exempt faculty from
// attendance/leave-day counting - only "BOTH" holidays do. Docs created
// before `appliesTo` existed have no such field; treat those as "BOTH" too,
// matching their prior (unconditional) behavior. A holiday given to some
// branches only is a day off for those branches' faculty (`department`);
// without a department only whole-college holidays count
// (lib/college/holidayScope.ts).
function appliesToFaculty(doc: { appliesTo?: string; years?: number[]; departments?: string[] }, department?: string | null): boolean {
  return holidayAppliesToFaculty(doc, department);
}

/** The department of the faculty member linked to login `uid` (null when none) - for the per-branch holidays above. */
export async function facultyDepartmentOf(db: Firestore, collegeId: string, uid: string): Promise<string | null> {
  const snap = await db.collection("colleges").doc(collegeId).collection("facultyMembers")
    .where("userUid", "==", uid).limit(1).get().catch(() => null);
  const dept = snap?.docs[0]?.data().department;
  return typeof dept === "string" && dept ? dept : null;
}

// Counts colleges/{collegeId}/holidays docs (the Academic Calendar Holiday
// list Office maintains - see api/college/holidays) whose `date` falls in
// [start, endExclusive) - shared by the monthly and yearly Leave History
// Report routes to fill the "Holidays" column, which used to be a bare "-".
// Students-only holidays are excluded - that column is about faculty's own
// leave register.

export async function countHolidaysInRange(
  db: Firestore,
  collegeId: string,
  start: Date,
  endExclusive: Date
): Promise<number> {
  const snap = await db
    .collection("colleges").doc(collegeId).collection("holidays")
    .where("date", ">=", start)
    .where("date", "<", endExclusive)
    .get();
  return snap.docs.filter((d) => appliesToFaculty(d.data() as { appliesTo?: string; years?: number[]; departments?: string[] })).length;
}

// One query for the whole year, bucketed by month, instead of 12 separate
// range queries - same rationale as computeYearlyLeaveSummary batching its
// own Firestore reads.
export async function countHolidaysPerMonth(
  db: Firestore,
  collegeId: string,
  year: number
): Promise<number[]> {
  const start = new Date(year, 0, 1);
  const endExclusive = new Date(year + 1, 0, 1);
  const snap = await db
    .collection("colleges").doc(collegeId).collection("holidays")
    .where("date", ">=", start)
    .where("date", "<", endExclusive)
    .get();

  const counts = new Array(12).fill(0) as number[];
  for (const doc of snap.docs) {
    const data = doc.data() as { date: { toDate(): Date }; appliesTo?: string; years?: number[]; departments?: string[] };
    if (!appliesToFaculty(data)) continue;
    counts[data.date.toDate().getMonth()]++;
  }
  return counts;
}

// dateKey()-set of every faculty-applicable holiday date in [from, to]
// (inclusive) - feeds countWorkingDays in dayCounter.ts so a leave request
// spanning a declared holiday doesn't draw down balance for that day. See
// applications/route.ts POST for the authoritative (server-side) use.
// Students-only holidays are excluded - faculty still work those days.
// Faculty-applicable holiday name for a single calendar date, or null if
// today isn't a declared holiday - feeds the self-attendance check-in gate
// (see check-in/route.ts and today-status/route.ts) so marking attendance is
// blocked on a declared holiday the same way isSunday() blocks it on Sundays.
export interface DeclaredHolidayDoc {
  name?: string;
  appliesTo?: string;
  years?: number[];
  departments?: string[];
}

export async function getHolidaysOnDate(
  db: Firestore,
  collegeId: string,
  date: Date,
): Promise<DeclaredHolidayDoc[]> {
  const { start, end } = istDayBounds(date);
  const snap = await db
    .collection("colleges").doc(collegeId).collection("holidays")
    .where("date", ">=", start)
    .where("date", "<", end)
    .get();
  return snap.docs.map((d) => d.data() as DeclaredHolidayDoc);
}

/**
 * The declared holidays in [start, endExclusive), read once, then answered per department: IST
 * "YYYY-MM-DD" -> holiday name, only the ones that are a day off for that department's faculty.
 */
export async function holidayNamesByDepartment(
  db: Firestore,
  collegeId: string,
  start: Date,
  endExclusive: Date
): Promise<(department?: string | null) => Map<string, string>> {
  const snap = await db
    .collection("colleges").doc(collegeId).collection("holidays")
    .where("date", ">=", start)
    .where("date", "<", endExclusive)
    .get();
  const holidays = snap.docs.map((d) => d.data() as DeclaredHolidayDoc & { date: { toDate(): Date } });
  return (department) => new Map(
    holidays
      .filter((h) => appliesToFaculty(h, department))
      .map((h) => [istDateKey(h.date.toDate()), h.name || "Holiday"])
  );
}

export async function getHolidayNameForDate(
  db: Firestore,
  collegeId: string,
  date: Date,
  department?: string | null
): Promise<string | null> {
  const list = await getHolidaysOnDate(db, collegeId, date);
  const holiday = list.find((h) => appliesToFaculty(h, department));
  return holiday?.name ?? null;
}

export async function getHolidayDateKeys(
  db: Firestore,
  collegeId: string,
  from: Date,
  to: Date,
  department?: string | null
): Promise<Set<string>> {
  const start = istMidnightUTC(from);
  const endExclusive = istDayBounds(to).end;
  const snap = await db
    .collection("colleges").doc(collegeId).collection("holidays")
    .where("date", ">=", start)
    .where("date", "<", endExclusive)
    .get();
  return new Set(
    snap.docs
      .map((doc) => doc.data() as { date: { toDate(): Date }; appliesTo?: string; years?: number[]; departments?: string[] })
      .filter((h) => appliesToFaculty(h, department))
      .map((data) => dateKey(data.date.toDate()))
  );
}
