import type { Firestore } from "firebase-admin/firestore";
import { holidayAppliesToFaculty } from "@/lib/college/holidayScope";
import { istDateKey } from "./istTime";

// The college's declared holidays that are a day off for a member of staff of `department`, as IST "YYYY-MM-DD" keys
// (a holiday for some branches only is a day off for that branch's faculty - lib/college/holidayScope.ts). Read once
// per range; `byDepartment` answers any number of departments from that one read.
export async function facultyHolidayDates(db: Firestore, collegeId: string, from: Date, toExclusive: Date): Promise<(department?: string | null) => Set<string>> {
  const snap = await db.collection("colleges").doc(collegeId).collection("holidays")
    .where("date", ">=", from).where("date", "<", toExclusive).get()
    .catch((err) => { console.error("[facultyHolidays]", err); return null; });
  const docs = (snap?.docs ?? []).map((d) => d.data() as { date?: { toDate(): Date }; appliesTo?: string; years?: number[]; departments?: string[] });
  const memo = new Map<string, Set<string>>();
  return (department) => {
    const k = department ?? "";
    let set = memo.get(k);
    if (!set) {
      set = new Set(docs.filter((h) => h.date && holidayAppliesToFaculty(h, department)).map((h) => istDateKey(h.date!.toDate())));
      memo.set(k, set);
    }
    return set;
  };
}
