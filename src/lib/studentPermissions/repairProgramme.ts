import type { Firestore } from "firebase-admin/firestore";
import { PROGRAMME_ATTENDANCE } from "@/lib/programmes/rules";
import {
  applyOnDutyToEntries, coverOf, isPresentFromCover, onDutyDayRef, presentCountOf, releaseEntry, type OnDutyDay,
} from "@/lib/studentAttendance/onDuty";
import type { StudentAttendanceEntry, StudentAttendanceSession } from "@/types";
import { PERMISSION_KIND, type PermissionPayload } from "./types";

/**
 * Repairs Honors / Minor sessions marked before permissions reached them: an approved permission that never showed, or an
 * On Duty that stayed after the permission was withdrawn. Only entries of a student on a permission request for that date
 * are looked at, and class (tallied) attendance is never touched. Repeating it changes nothing.
 */
export function repairedEntries(
  entries: StudentAttendanceEntry[], day: OnDutyDay | null, periodNumber: number | undefined, submitted: boolean, studentIds: ReadonlySet<string>
): StudentAttendanceEntry[] {
  return entries.map((e) => {
    if (!studentIds.has(e.studentId)) return e;
    const cover = coverOf(day?.byStudent[e.studentId], periodNumber);
    if (cover === "ON_DUTY" || cover === "PRESENT") return applyOnDutyToEntries([e], day, periodNumber)[0];
    if (e.status !== "ON_DUTY" && !isPresentFromCover(e)) return e;
    if (cover === "GATE_PASS") return { ...e, status: "ABSENT", locked: "GATE_PASS" };
    return cover === null ? releaseEntry(e, submitted) : e; // a Unit Permission's own lock is that module's business
  });
}

export interface ProgrammeRepair {
  sessionId: string;
  date: string;
  before: StudentAttendanceEntry[];
  changes: { studentId: string; from: string | null; to: string | null }[];
}

/** Lists (and with `apply`, writes) the sessions of a college that need the repair. */
export async function repairProgrammeSessions(db: Firestore, collegeId: string, { apply }: { apply: boolean }): Promise<ProgrammeRepair[]> {
  const college = db.collection("colleges").doc(collegeId);
  const requests = await college.collection("approvalRequests").where("kind", "==", PERMISSION_KIND).get();
  const byDate = new Map<string, Set<string>>();
  for (const doc of requests.docs) {
    const p = (doc.data() as { payload: PermissionPayload }).payload;
    for (const date of p.coverageDates ?? []) {
      const ids = byDate.get(date) ?? new Set<string>();
      for (const s of p.students ?? []) ids.add(s.id);
      byDate.set(date, ids);
    }
  }

  const out: ProgrammeRepair[] = [];
  for (const [date, ids] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
    const sessions = await college.collection(PROGRAMME_ATTENDANCE).where("date", "==", date).get();
    for (const doc of sessions.docs) {
      const repair = await db.runTransaction(async (tx) => {
        const [snap, daySnap] = await Promise.all([tx.get(doc.ref), tx.get(onDutyDayRef(db, collegeId, date))]);
        if (!snap.exists) return null;
        const s = snap.data() as StudentAttendanceSession;
        const day = daySnap.exists ? ({ ...daySnap.data(), byStudent: daySnap.data()?.byStudent ?? {} } as OnDutyDay) : null;
        const entries = repairedEntries(s.entries ?? [], day, s.periodNumber, s.status === "SUBMITTED", ids);
        const changes = entries.flatMap((e, i) => (e === s.entries[i] ? [] : [{ studentId: e.studentId, from: s.entries[i].status, to: e.status }]));
        if (changes.length === 0) return null;
        if (apply) tx.update(doc.ref, { entries, presentCount: presentCountOf(entries), updatedAt: new Date() });
        return { sessionId: doc.id, date, before: s.entries, changes };
      });
      if (repair) out.push(repair);
    }
  }
  return out;
}
