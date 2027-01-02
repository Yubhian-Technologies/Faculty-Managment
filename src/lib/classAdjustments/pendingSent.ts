import type { Firestore } from "firebase-admin/firestore";
import type { ClassAdjustment } from "@/types";
import { isLapsedRequest, legDateOf } from "./rules";

// A period the faculty member has ASKED a colleague to take, not answered yet: it does not open for the sender
// (Mark Attendance, submit, elective card, check-out list). A pending request changes nothing else on their day, so a
// back-to-back period used to sit on the same sheet as the one they meant to post and went in as all Present - after
// which the colleague could not accept. To mark it themselves they cancel the request first. A request whose date
// has passed is lapsed and blocks nothing (Late Marking).

export interface PendingSentPeriod {
  assignmentId: string;
  periodNumber: number;
  colleagueName: string;
  /** Elective / Honors / Minor batches are handed over with a leg per section. */
  elective?: { groupId: string; batch: string };
}

const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

export function pendingSentFrom(adjustments: ClassAdjustment[], facultyId: string, date: string, today: string): PendingSentPeriod[] {
  return adjustments
    .filter((a) => a.status === "PENDING" && a.requesterFacultyId === facultyId && !isLapsedRequest(a, today))
    .flatMap((a) => (a.legs ?? [])
      .filter((l) => l.fromFacultyId === facultyId && legDateOf(a, l) === date)
      .map((l) => ({
        assignmentId: l.fromAssignmentId, periodNumber: l.periodNumber, colleagueName: l.toFacultyName,
        ...(l.elective ? { elective: { groupId: l.elective.groupId, batch: l.elective.batch } } : {}),
      })));
}

export function pendingSentFor(
  pending: PendingSentPeriod[], periodNumber: number,
  by: { assignmentIds?: string[]; elective?: { groupId: string; batch: string } },
): PendingSentPeriod | null {
  return pending.find((p) => p.periodNumber === periodNumber && (
    !!by.assignmentIds?.includes(p.assignmentId)
    || (!!by.elective && p.elective?.groupId === by.elective.groupId && p.elective.batch === by.elective.batch)
  )) ?? null;
}

export const pendingSentMessage = (p: PendingSentPeriod) =>
  `Unable to mark Period ${p.periodNumber}. Your adjustment request to ${p.colleagueName} is not accepted yet. Cancel it in Work Adjustments to mark the class yourself.`;

/** Read live (a request just sent must block at once). Same two single-field queries as the adjustments in force. */
export async function loadPendingSent(db: Firestore, collegeId: string, facultyId: string, date: string): Promise<PendingSentPeriod[]> {
  const today = istToday();
  if (date < today) return [];
  const col = db.collection("colleges").doc(collegeId).collection("classAdjustments");
  const snaps = await Promise.all(["date", "swapDate"].map((field) => col.where(field, "==", date).get()));
  const byId = new Map(snaps.flatMap((s) => s.docs).map((d) => [d.id, d.data() as ClassAdjustment]));
  return pendingSentFrom([...byId.values()], facultyId, date, today);
}
