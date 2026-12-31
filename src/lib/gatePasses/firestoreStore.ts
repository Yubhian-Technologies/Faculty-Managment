import type { Firestore, Transaction } from "firebase-admin/firestore";
import { GatePassError } from "./errors";
import type { GatePassStore, UpdateOutcome } from "./ports";
import { blocksNewPass, compactDate, expireIfDue, formatPassNumber, hhmmMinus, holdsDayLock } from "./rules";
import type { GatePass } from "./types";

/**
 * Writes a pass's attendance lock inside the store's own transaction (one blind write, no reads). Injected, so this module
 * imports no attendance code: the implementation lives in lib/gatePassAttendance and is wired in wiring.ts.
 */
export interface AttendanceLockWriter {
  set(tx: Transaction, collegeId: string, cover: { passId: string; passDate: string; studentId: string; periods: number[]; /** HH:MM the student leaves (the first period's start minus any early-leave minutes), shown beside the lock on Mark Attendance. */ leaveTime?: string }): void;
  /** After an approval: sessions already opened for these periods (a lab is marked as one block, ahead of its later periods) take the lock. */
  lockSessions?(collegeId: string, locked: { passDate: string; studentId: string; year: number; section: string; periods: number[] }): Promise<void>;
  /** After a part-way withdrawal / revoke: sessions already opened for the freed periods stop holding the lock. */
  releaseSessions?(collegeId: string, freed: { passDate: string; studentId: string; year: number; section: string; periods: number[] }): Promise<void>;
}

// Firestore version of the store.
//   colleges/{c}/gatePasses/{id}                   the pass
//   colleges/{c}/gatePassLocks/{studentId}__{date} { passId } of the PENDING / APPROVED pass holding the day (one that is over gives way)
//   colleges/{c}/gatePassCounters/{YYYYMMDD}       { count } - last pass number given that day
//   colleges/{c}/onDutyDays/{date}                 the attendance lock of an APPROVED pass, as source "gatepass:{id}" (via the writer)
// Every list query uses equality / `in` / `array-contains` only (no orderBy), so no composite index is needed;
// the caller sorts. ponytail: each list returns at most its limit, unordered. The day-scoped ones cannot reach it in
// practice; a student with over 200 passes would see an arbitrary 200. Add an indexed orderBy then.

const LIMIT = 200;
const DEPARTMENT_LIMIT = 1000; // several days of one department, every status
const IN_LIMIT = 30; // Firestore's cap on `in` values

// Firestore here runs without ignoreUndefinedProperties, so an `undefined` anywhere would throw.
const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const chunks = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

export function createFirestoreStore(db: Firestore, lockWriter?: AttendanceLockWriter): GatePassStore {
  const col = (c: string, name: string) => db.collection("colleges").doc(c).collection(name);
  const passes = (c: string) => col(c, "gatePasses");
  const lockRef = (c: string, p: Pick<GatePass, "studentId" | "passDate">) => col(c, "gatePassLocks").doc(`${p.studentId}__${p.passDate}`);
  const fromSnap = (snaps: FirebaseFirestore.QueryDocumentSnapshot[]) => snaps.map((s) => s.data() as GatePass);

  return {
    async get(collegeId, id) {
      const snap = await passes(collegeId).doc(id).get();
      return snap.exists ? (snap.data() as GatePass) : null;
    },

    async listByStudent(collegeId, studentUid) {
      return fromSnap((await passes(collegeId).where("studentUid", "==", studentUid).limit(LIMIT).get()).docs);
    },

    async listByStudentOn(collegeId, studentUid, dates) {
      const snaps = await Promise.all(chunks(dates, IN_LIMIT).map((group) =>
        passes(collegeId).where("studentUid", "==", studentUid).where("passDate", "in", group).limit(LIMIT).get()));
      return snaps.flatMap((s) => fromSnap(s.docs));
    },

    async slotHolder(collegeId, studentId, passDate) {
      const passId = ((await lockRef(collegeId, { studentId, passDate }).get()).data() as { passId?: string } | undefined)?.passId;
      return passId ? this.get(collegeId, passId) : null;
    },

    async listByDepartments(collegeId, departments, dates) {
      const out: GatePass[] = [];
      for (const department of new Set(departments)) {
        for (const group of chunks(dates, IN_LIMIT)) {
          out.push(...fromSnap((await passes(collegeId).where("department", "==", department).where("passDate", "in", group).limit(DEPARTMENT_LIMIT).get()).docs));
        }
      }
      return out;
    },

    async pendingByDepartments(collegeId, departments, passDate) {
      const out: GatePass[] = [];
      for (const group of chunks([...new Set(departments)], IN_LIMIT)) {
        out.push(...fromSnap((await passes(collegeId).where("passDate", "==", passDate).where("status", "==", "PENDING").where("department", "in", group).limit(LIMIT).get()).docs));
      }
      return out;
    },

    async listByApprover(collegeId, uid, passDate, status) {
      return fromSnap((await passes(collegeId).where("passDate", "==", passDate).where("status", "==", status).where("approverUids", "array-contains", uid).limit(LIMIT).get()).docs);
    },

    async listByCollege(collegeId, from, to, limit) {
      return fromSnap((await passes(collegeId).where("passDate", ">=", from).where("passDate", "<=", to).limit(limit).get()).docs);
    },

    async approvedOn(collegeId, passDate) {
      return fromSnap((await passes(collegeId).where("passDate", "==", passDate).where("status", "==", "APPROVED").limit(DEPARTMENT_LIMIT).get()).docs);
    },

    async pendingBatch(collegeId) {
      return fromSnap((await passes(collegeId).where("status", "==", "PENDING").limit(LIMIT).get()).docs);
    },

    async create(collegeId, pass, now) {
      const lock = lockRef(collegeId, pass);
      return db.runTransaction(async (tx) => {
        const heldBy = ((await tx.get(lock)).data() as { passId?: string } | undefined)?.passId;
        const held = heldBy ? ((await tx.get(passes(collegeId).doc(heldBy))).data() as GatePass | undefined) : undefined;
        if (held && blocksNewPass(held, now)) throw new GatePassError("CONFLICT", "You already have a gate pass request for today.");
        const due = held ? expireIfDue(held, now) : null;
        const expired = held && due ? { ...due, version: held.version + 1 } : null;
        if (expired) tx.set(passes(collegeId).doc(expired.id), clean(expired));
        tx.set(lock, { passId: pass.id, studentId: pass.studentId, passDate: pass.passDate });
        tx.set(passes(collegeId).doc(pass.id), clean(pass));
        return { expired };
      });
    },

    async update(collegeId, id, mutate: (current: GatePass) => UpdateOutcome) {
      const ref = passes(collegeId).doc(id);
      // Periods an APPROVED pass gives back with this decision (a part-way withdrawal or revoke), for the clean-up below.
      let freed: number[] = [];
      let locked: number[] = []; // the periods an approval has just locked
      const result = await db.runTransaction(async (tx) => {
        freed = [];
        locked = [];
        const snap = await tx.get(ref);
        if (!snap.exists) throw new GatePassError("NOT_FOUND", "Gate pass not found. It may have been deleted.");
        const current = snap.data() as GatePass;
        const { next, assignPassNumber, lock } = mutate(current);
        if (lock && current.status === "APPROVED" && current.periods?.length) {
          freed = current.periods.map((p) => p.period).filter((n) => !lock.includes(n));
        } else if (lock) locked = lock;
        // A lock with nobody to write it would approve a pass and leave attendance unprotected: refuse the whole decision.
        if (lock && !lockWriter) throw new Error("gate pass attendance lock writer is not configured");
        const saved: GatePass = { ...next, version: current.version + 1 };
        // The slot is freed only while THIS pass holds it: closing one that is over must not free a newer pass's slot.
        const freesSlot = !holdsDayLock(saved.status)
          && ((await tx.get(lockRef(collegeId, saved))).data() as { passId?: string } | undefined)?.passId === saved.id;
        // Reads come before writes: the counter is read now, written below.
        if (assignPassNumber) {
          const counter = col(collegeId, "gatePassCounters").doc(compactDate(saved.passDate));
          const count = ((await tx.get(counter)).data() as { count?: number } | undefined)?.count ?? 0;
          saved.passNumber = formatPassNumber(saved.passDate, count + 1);
          tx.set(counter, { count: count + 1 });
        }
        tx.set(ref, clean(saved));
        if (freesSlot) tx.delete(lockRef(collegeId, saved));
        // The decision and its attendance lock commit together or not at all (one extra write, on the day's on-duty document).
        if (lock && lockWriter) lockWriter.set(tx, collegeId, { passId: saved.id, passDate: saved.passDate, studentId: saved.studentId, periods: lock, leaveTime: hhmmMinus(saved.fromTime, saved.graceMinutes ?? 0) });
        return saved;
      });
      // A period of a block that was already opened for marking (a continuous lab is opened together, so its later
      // periods can exist before they start) carries the lock in its own entries: give those back too. Best effort - the
      // decision is already saved - and it costs nothing unless periods were actually freed.
      if (locked.length > 0 && lockWriter?.lockSessions) {
        try {
          await lockWriter.lockSessions(collegeId, { passDate: result.passDate, studentId: result.studentId, year: result.year, section: result.section, periods: locked });
        } catch (err) {
          console.error("[gate-passes] could not lock the pass's periods in already-opened sessions", err);
        }
      }
      if (freed.length > 0 && lockWriter?.releaseSessions) {
        try {
          await lockWriter.releaseSessions(collegeId, { passDate: result.passDate, studentId: result.studentId, year: result.year, section: result.section, periods: freed });
        } catch (err) {
          console.error("[gate-passes] could not release the freed periods in already-opened sessions", err);
        }
      }
      return result;
    },
  };
}
