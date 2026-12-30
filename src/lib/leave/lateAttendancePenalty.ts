import type { Firestore } from "firebase-admin/firestore";
import { BALANCES_COL, REQUESTS_COL, balanceDocId } from "./balanceEngine";
import { DEFAULT_LATE_DEDUCTION, lateDeductionRef, readLateDeduction } from "./lateDeductionRule";
import { getISTParts } from "@/lib/attendance/istTime";

// The rule (on / off, every N late check-ins -> X days) is the college's own, lib/leave/lateDeductionRule.ts. The
// year's counter keeps: count (all late days), pending (late days towards the next deduction) and uncounted (dates
// that were late while the rule was off - they never count towards a deduction). A counter from before `pending`
// existed was on the 3-per-deduction rule.
type Counter = { count?: number; pending?: number; uncounted?: string[] };
const pendingOf = (c: Counter) => c.pending ?? (c.count ?? 0) % DEFAULT_LATE_DEDUCTION.lateCount;
// The IST calendar day: callers pass IST midnight or a UTC midnight, and ambient getters put the former on the day before
// on a UTC server (a late mark on 01/01 counted in the previous year).
const dayKey = (d: Date) => { const p = getISTParts(d); return `${p.year}-${p.month}-${p.day}`; };

export const LATE_COUNTERS_COL = (collegeId: string, db: Firestore) =>
  db.collection("colleges").doc(collegeId).collection("lateAttendanceCounters");

function counterDocId(uid: string, year: number) {
  return `${uid}_${year}`;
}

// Every N late check-ins across the calendar year (not reset monthly) auto-deduct X days of Casual Leave, per the
// college's rule - called from check-in/route.ts right after a late check-in is recorded. Never blocks the check-in
// response if it fails - see the try/catch at its call site.
//
// The deduction is recorded two ways so it shows up everywhere a real leave deduction would: directly on the CL
// leaveBalances doc (same field commitApproval() mutates), and as an auto-APPROVED LeaveRequest doc tagged
// isLateAttendancePenalty so it appears in the CL/"All" leave history - see LeaveHistoryRow.
export async function recordLateCheckIn(
  db: Firestore,
  collegeId: string,
  uid: string,
  employeeName: string,
  department: string,
  today: Date
): Promise<void> {
  const year = getISTParts(today).year;
  const counterRef = LATE_COUNTERS_COL(collegeId, db).doc(counterDocId(uid, year));
  const balanceRef = BALANCES_COL(collegeId, db).doc(balanceDocId(uid, "CL", year));
  const requestRef = REQUESTS_COL(collegeId, db).doc();
  const now = new Date();

  await db.runTransaction(async (tx) => {
    // Every read before any write (a Firestore transaction rule).
    const [counterSnap, balanceSnap, ruleSnap] = await Promise.all([tx.get(counterRef), tx.get(balanceRef), tx.get(lateDeductionRef(db, collegeId))]);
    const rule = readLateDeduction(ruleSnap.data());
    const counter = (counterSnap.data() ?? {}) as Counter;
    const count = (counter.count ?? 0) + 1;
    const pending = pendingOf(counter) + (rule.enabled ? 1 : 0);
    const due = rule.enabled && pending >= rule.lateCount;

    tx.set(counterRef, {
      collegeId, uid, year, count, pending: due ? 0 : pending, updatedAt: now,
      ...(rule.enabled ? {} : { uncounted: [...(counter.uncounted ?? []), dayKey(today)] }),
    }, { merge: true });

    if (!due) return;

    const balanceData = balanceSnap.data() ?? {};
    tx.set(
      balanceRef,
      {
        collegeId, uid, leaveTypeCode: "CL", year,
        used: (balanceData.used as number | undefined ?? 0) + rule.days,
        updatedAt: now,
      },
      { merge: true }
    );

    tx.set(requestRef, {
      collegeId,
      uid,
      employeeName,
      department,
      leaveTypeCode: "CL",
      fromDate: today,
      toDate: today,
      totalDays: rule.days,
      latesCovered: rule.lateCount,
      reason: `Automatic deduction - reached ${count} late check-ins this year (every ${rule.lateCount} late check-ins deducts ${rule.days} Casual Leave)`,
      status: "APPROVED",
      isLateAttendancePenalty: true,
      createdAt: now,
      updatedAt: now,
    });
  });
}

// Reverses recordLateCheckIn's effect for one specific late check-in date - used when an HOD retroactively grants
// check-in permission for a day that already has a late check-in recorded (check-in-permission/route.ts), and when a
// forenoon leave is approved after the person already checked in that day (attendanceSync.ts) - the live check-in
// route only judges lateness AT THE MOMENT of check-in.
//
// Takes one late day back: the count drops, and so does the progress towards the next deduction. When that day
// was already used up by a deduction (nothing pending), one deduction is removed (its own days restored, the record
// deleted so leave history stops showing it) - the one dated this day, else the latest - and the other late days it
// covered go back to pending, so the next late check-in deducts once, not a second time.
export async function reverseLateCheckIn(
  db: Firestore,
  collegeId: string,
  uid: string,
  date: Date,
): Promise<void> {
  const year = getISTParts(date).year;
  const counterRef = LATE_COUNTERS_COL(collegeId, db).doc(counterDocId(uid, year));
  const balanceRef = BALANCES_COL(collegeId, db).doc(balanceDocId(uid, "CL", year));
  const penaltiesQuery = REQUESTS_COL(collegeId, db)
    .where("uid", "==", uid)
    .where("isLateAttendancePenalty", "==", true);
  const timeOf = (v: unknown) => {
    const d = v && typeof (v as { toDate?: () => Date }).toDate === "function" ? (v as { toDate: () => Date }).toDate() : v instanceof Date ? v : null;
    return d ? d.getTime() : 0;
  };

  const now = new Date();
  await db.runTransaction(async (tx) => {
    const [counterSnap, balanceSnap, penaltiesSnap] = await Promise.all([
      tx.get(counterRef),
      tx.get(balanceRef),
      tx.get(penaltiesQuery),
    ]);
    const counter = (counterSnap.data() ?? {}) as Counter;
    const count = Math.max(0, (counter.count ?? 0) - 1);
    const save = (more: Partial<Counter>) => tx.set(counterRef, { collegeId, uid, year, count, ...more, updatedAt: now }, { merge: true });
    // Late while the rule was off: it never counted towards a deduction.
    if (counter.uncounted?.includes(dayKey(date))) {
      save({ pending: pendingOf(counter), uncounted: counter.uncounted.filter((k) => k !== dayKey(date)) });
      return;
    }
    const pending = pendingOf(counter);

    const penalties = penaltiesSnap.docs.filter((d) => {
      const t = timeOf(d.get("fromDate"));
      return t && getISTParts(new Date(t)).year === year;
    });
    if (pending > 0 || penalties.length === 0) {
      save({ pending: Math.max(0, pending - 1) });
      return;
    }
    const thisDay = penalties.find((d) => dayKey(new Date(timeOf(d.get("fromDate")))) === dayKey(date));
    const drop = thisDay ?? [...penalties].sort((a, b) => timeOf(b.get("fromDate")) - timeOf(a.get("fromDate")) || timeOf(b.get("createdAt")) - timeOf(a.get("createdAt")))[0];
    save({ pending: Math.max(0, ((drop.get("latesCovered") as number | undefined) ?? DEFAULT_LATE_DEDUCTION.lateCount) - 1) });
    const balanceData = balanceSnap.data() ?? {};
    tx.set(
      balanceRef,
      {
        collegeId, uid, leaveTypeCode: "CL", year,
        used: Math.max(0, (balanceData.used as number | undefined ?? 0) - ((drop.get("totalDays") as number | undefined) ?? DEFAULT_LATE_DEDUCTION.days)),
        updatedAt: now,
      },
      { merge: true },
    );
    tx.delete(drop.ref);
  });
}
