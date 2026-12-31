import type { Firestore } from "firebase-admin/firestore";
import type { AttendanceLockWriter } from "@/lib/gatePasses/firestoreStore";
import { FieldValue } from "firebase-admin/firestore";
import { addOnDutyInTx, formatLeaveTime, gateLeaveKey, gatePassSourceId, onDutyDayRef, lockGatePassInSessions, releaseGatePassFromSessions, removeOnDutyInTx, setOnDutyLabelInTx } from "@/lib/studentAttendance/onDuty";


// The ONE bridge between Day Scholar gate passes and student attendance. The gate pass module
// (src/lib/gatePasses) imports no attendance code - gatePasses/noAttendance.test.ts enforces that
// and allows only wiring.ts to reach this folder. What it needs from attendance is a single blind
// write, made inside the pass's own transaction:
//
//   colleges/{c}/onDutyDays/{date}  byStudent.{studentId}."gatepass:{passId}" = [period numbers]
//
// Attendance reads that document anyway whenever it builds a period's roster (see onDuty.ts), so
// the lock costs NO extra reads there, and one write per approve / withdraw / revoke here. A
// student covered by it shows as ABSENT with `locked: "GATE_PASS"`; marks for it are refused.
// A continuous lab is opened and marked as one block, so a pass approved during it can cover periods that already say
// Present: lockSessions locks those too, right after the approval (one query limited to the pass's own periods).
// A part-way withdrawal / revoke frees only periods that have not started. Usually nothing exists for
// them yet, but a continuous lab block is opened together, so its later periods may already be sessions
// holding the lock in their entries: releaseSessions gives those back (one query, writes only what changes,
// run after the decision is saved).

export function createAttendanceLockWriter(db: Firestore): AttendanceLockWriter {
  return {
    set(tx, collegeId, c) {
      const cover = { sourceId: gatePassSourceId(c.passId), dates: [c.passDate], studentIds: [c.studentId] };
      // Replaces this pass's coverage with exactly `periods`; an empty list removes it (other sources are untouched).
      if (c.periods.length > 0) {
        addOnDutyInTx(tx, db, collegeId, { ...cover, periods: c.periods });
        // The leaving time rides beside the coverage (labels.{passId}) so Mark Attendance can show "Gate Pass (leaves 11:30 AM)".
        const label = c.leaveTime ? formatLeaveTime(c.leaveTime) : null;
        if (label) setOnDutyLabelInTx(tx, db, collegeId, c.passDate, c.passId, label);
        // The raw time also rides by student, so the period the student leaves DURING (before the pass's first period) can show it.
        if (c.leaveTime) setOnDutyLabelInTx(tx, db, collegeId, c.passDate, gateLeaveKey(c.studentId), c.leaveTime);
      } else {
        removeOnDutyInTx(tx, db, collegeId, cover);
        tx.set(onDutyDayRef(db, collegeId, c.passDate), { date: c.passDate, labels: { [gateLeaveKey(c.studentId)]: FieldValue.delete(), [c.passId]: FieldValue.delete() } }, { merge: true });
      }
    },
    async lockSessions(collegeId, locked) {
      await lockGatePassInSessions(db, collegeId, locked);
    },
    async releaseSessions(collegeId, freed) {
      await releaseGatePassFromSessions(db, collegeId, freed);
    },
  };
}
