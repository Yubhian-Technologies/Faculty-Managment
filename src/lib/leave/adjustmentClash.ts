import type { Firestore } from "firebase-admin/firestore";
import { dmy } from "@/lib/utils";
import type { ClassAdjustment } from "@/types/classAdjustment";
import { legDateOf } from "@/lib/classAdjustments/rules";

/** A period can't be handed over through Work Adjustments and given to a leave substitute at the same time: the
 *  message naming the first of the person's own waiting adjustments that holds one of these periods, or null. */
export async function waitingAdjustmentClash(
  db: Firestore, collegeId: string, facultyId: string, periods: { date: string; timetableSlotId: string }[],
): Promise<string | null> {
  if (periods.length === 0) return null;
  const wanted = new Set(periods.map((p) => `${p.date}|${p.timetableSlotId}`));
  const snap = await db.collection("colleges").doc(collegeId).collection("classAdjustments").where("facultyIds", "array-contains", facultyId).get();
  for (const d of snap.docs) {
    const a = d.data() as ClassAdjustment;
    if (a.status !== "PENDING") continue;
    const leg = (a.legs ?? []).find((l) => l.fromFacultyId === facultyId && wanted.has(`${legDateOf(a, l)}|${l.slotId}`));
    if (leg) return `You have a class adjustment waiting for ${leg.sectionName} period ${leg.periodNumber} on ${dmy(legDateOf(a, leg))}. Cancel it on Work Adjustments before applying for leave.`;
  }
  return null;
}
