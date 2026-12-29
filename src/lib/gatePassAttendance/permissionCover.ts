import type { Firestore } from "firebase-admin/firestore";
import type { ApproverDirectory } from "@/lib/gatePasses/ports";
import { coversPeriod, isLockSource, loadOnDutyDay } from "@/lib/studentAttendance/onDuty";

// The bridge's read side (wired in gatePasses/wiring.ts only): which periods of the day an approved Student Permission
// (or another official duty) covers for a student - On Duty while its proof is awaited, a Present cover once verified.
// Attendance itself needs nothing from here: coverOf() already ranks both above a gate pass, whichever came first. This
// only lets the gate pass SAY so, instead of telling the student those periods will be marked absent. One document read.

export function createPermissionLookup(db: Firestore): ApproverDirectory["permittedPeriods"] {
  return async (collegeId, date, studentId, periods) => {
    const sources = (await loadOnDutyDay(db, collegeId, date))?.byStudent[studentId] ?? {};
    // Gate passes and Unit Permissions only lock a mark; they are not a permission.
    const official = Object.fromEntries(Object.entries(sources).filter(([id]) => !isLockSource(id)));
    return periods.filter((p) => coversPeriod(official, p));
  };
}
