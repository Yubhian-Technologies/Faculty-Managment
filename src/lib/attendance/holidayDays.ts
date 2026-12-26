import type { Firestore } from "firebase-admin/firestore";
import { holidayAppliesToFaculty } from "@/lib/college/holidayScope";
import type { DeclaredHolidayDoc } from "@/lib/leave/holidaysCount";
import { istDateKey } from "./istTime";

// The college's declared holidays (Academic Calendar > Holidays) inside a month, so the month views and exports can show
// a day nobody checked in on as Holiday instead of Absent (fillMissingDays). Read once per month; a person's own days
// follow from it (a holiday given to some branches only is a day off for those branches' faculty).

export interface HolidayDay { key: string; doc: DeclaredHolidayDoc }

export async function loadHolidayDays(db: Firestore, collegeId: string, monthStart: Date, monthEnd: Date): Promise<HolidayDay[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("holidays")
    .where("date", ">=", monthStart).where("date", "<", monthEnd).get();
  const out: HolidayDay[] = [];
  for (const d of snap.docs) {
    const data = d.data() as DeclaredHolidayDoc & { date?: { toDate(): Date } };
    if (data.date?.toDate) out.push({ key: istDateKey(data.date.toDate()), doc: data });
  }
  return out;
}

/** The IST date keys that are a holiday for a person of `department` (whole-college holidays always; branch ones for its branches). */
export function holidayKeysFor(days: HolidayDay[], department?: string | null): Set<string> {
  return new Set(days.filter((h) => holidayAppliesToFaculty(h.doc, department || null)).map((h) => h.key));
}
