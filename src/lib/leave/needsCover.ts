import type { Firestore } from "firebase-admin/firestore";
import { resolveRequiredPeriods, UNDECIDED_LEAVE_STATUSES, type RequiredPeriod } from "@/lib/leave/periodCoverage";
import { getHolidayDateKeys } from "@/lib/leave/holidaysCount";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { isoDateKey, todayISODate } from "@/lib/leave/dayCounter";
import type { LeaveRequest, PeriodSubstitution } from "@/types/leave";

// Leaves with a class nobody has been asked to take - for example a class that came back after a semester's dates were
// extended, when the leave had already been approved with no substitute for it. READ ONLY.

/** Approved leaves and every leave still being decided. */
export const SCAN_COVER_STATUSES = ["APPROVED", ...UNDECIDED_LEAVE_STATUSES] as const;

type PeriodRef = { date: string; timetableSlotId: string; sectionId: string; periodNumber: number; subjectId: string; classSlots?: PeriodRef[] };
type CoverSource = Pick<LeaveRequest, "periodSubstitutions" | "pendingPeriodSubstitutions">;

const slotKey = (p: { date: string; timetableSlotId: string }) => `${p.date}|${p.timetableSlotId}`;
// A republish gives every slot a new id, so a class is also known by where it sits.
const placeKey = (p: { date: string; sectionId: string; periodNumber: number; subjectId: string }) => `${p.date}|${p.sectionId}|${p.periodNumber}|${p.subjectId}`;

/** Keys of every class that already has a substitute named, or one waiting to accept (by slot id and by placement). */
export function coveredSlotKeys(req: Partial<CoverSource>): Set<string> {
  const keys = new Set<string>();
  for (const s of [...(req.periodSubstitutions ?? []), ...(req.pendingPeriodSubstitutions ?? [])] as PeriodSubstitution[]) {
    keys.add(slotKey(s));
    keys.add(placeKey(s));
  }
  return keys;
}

/** The required periods that have no substitute yet. A class taught to several sections counts as covered when any of its slots is. */
export function uncoveredPeriods<T extends PeriodRef>(required: T[], req: Partial<CoverSource>): T[] {
  const covered = coveredSlotKeys(req);
  return required.filter((p) => ![p, ...(p.classSlots ?? [])].some((s) => covered.has(slotKey(s)) || covered.has(placeKey(s))));
}

export interface NeedsCoverRow {
  id: string; uid: string; employeeName: string; department: string; leaveTypeCode: string; status: string;
  fromDate: string; toDate: string;
  periods: { date: string; periodNumber: number; subjectName: string; sectionName?: string }[];
}

const dayOf = (v: unknown): string => (v && typeof (v as { toDate?: unknown }).toDate === "function" ? isoDateKey((v as { toDate(): Date }).toDate()) : String(v ?? "").slice(0, 10));

export async function findNeedsCover(
  db: Firestore, collegeId: string,
  opts: { departments: string[] | null; statuses: readonly string[]; exceptUid?: string },
): Promise<NeedsCoverRow[]> {
  const today = todayISODate();
  const floor = new Date(`${today}T00:00:00Z`);
  floor.setUTCDate(floor.getUTCDate() - 1);
  const snap = await db.collection("colleges").doc(collegeId).collection("leaveRequests")
    .where("status", "in", [...opts.statuses]).where("toDate", ">=", floor).get();
  const rows: NeedsCoverRow[] = [];
  for (const doc of snap.docs) {
    const r = { id: doc.id, ...doc.data() } as LeaveRequest & { id: string };
    if (opts.exceptUid && r.uid === opts.exceptUid) continue;
    if (opts.departments && !opts.departments.includes(r.department ?? "")) continue;
    const from = dayOf(r.fromDate), to = dayOf(r.toDate);
    if (to < today) continue;
    const start = from < today ? today : from;
    try {
      const facultyId = await resolveFacultyMemberId(db, collegeId, r.uid);
      const fromD = new Date(`${start}T00:00:00`), toD = new Date(`${to}T00:00:00`);
      const holidays = await getHolidayDateKeys(db, collegeId, fromD, toD, r.department);
      const required = await resolveRequiredPeriods(db, collegeId, facultyId, fromD, toD, holidays,
        { isHalfDay: r.isHalfDay, halfDaySession: r.halfDaySession, firstDayHalf: from < today ? undefined : r.firstDayHalf, lastDayHalf: r.lastDayHalf });
      const open = uncoveredPeriods(required, r);
      if (open.length === 0) continue;
      rows.push({
        id: r.id, uid: r.uid, employeeName: r.employeeName, department: r.department ?? "", leaveTypeCode: r.leaveTypeCode ?? "", status: r.status,
        fromDate: from, toDate: to,
        periods: open.map((p: RequiredPeriod) => ({ date: p.date, periodNumber: p.periodNumber, subjectName: p.subjectName, ...(p.sectionName ? { sectionName: p.sectionName } : {}) })),
      });
    } catch (err) {
      console.error("[needsCover] leave", doc.id, err);
    }
  }
  return rows.sort((a, b) => a.fromDate.localeCompare(b.fromDate) || a.employeeName.localeCompare(b.employeeName));
}
