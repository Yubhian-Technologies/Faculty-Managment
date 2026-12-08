import type { Firestore, Transaction } from "firebase-admin/firestore";
import { GatePassError } from "./errors";
import type { GatePassStore, UpdateOutcome } from "./ports";
import { compactDate, formatPassNumber, holdsDayLock } from "./rules";
import type { GatePass } from "./types";

/**
 * Writes a pass's attendance lock inside the store's own transaction (one blind write, no reads). Injected, so this module
 * imports no attendance code: the implementation lives in lib/gatePassAttendance and is wired in wiring.ts.
 */
export interface AttendanceLockWriter {
  set(tx: Transaction, collegeId: string, cover: { passId: string; passDate: string; studentId: string; periods: number[] }): void;
  /** After a part-way withdrawal / revoke: sessions already opened for the freed periods stop holding the lock. */
  releaseSessions?(collegeId: string, freed: { passDate: string; studentId: string; year: number; section: string; periods: number[] }): Promise<void>;
}

// Firestore version of the store.
//   colleges/{c}/gatePasses/{id}                   the pass
//   colleges/{c}/gatePassLocks/{studentId}__{date} exists while the student has a PENDING / APPROVED pass that day
//   colleges/{c}/gatePassCounters/{YYYYMMDD}       { count } - last pass number given that day
//   colleges/{c}/onDutyDays/{date}                 the attendance lock of an APPROVED pass, as source "gatepass:{id}" (via the writer)
// Every list query uses equality / `in` / `array-contains` only (no orderBy), so no composite index is needed;
// the caller sorts. ponytail: each list returns at most LIMIT documents, unordered - a student with over 200
// passes (or a department with over 200 pending) would see an arbitrary 200. Add an indexed orderBy then.

const LIMIT = 200;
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

    async listByDepartments(collegeId, departments, dates) {
      const out: GatePass[] = [];
      for (const department of departments) {
        for (const group of chunks(dates, IN_LIMIT)) {
          out.push(...fromSnap((await passes(collegeId).where("department", "==", department).where("passDate", "in", group).limit(LIMIT).get()).docs));
        }
      }
      return out;
    },

    async pendingByDepartments(collegeId, departments) {
      const out: GatePass[] = [];
      for (const group of chunks(departments, IN_LIMIT)) {
        out.push(...fromSnap((await passes(collegeId).where("status", "==", "PENDING").where("department", "in", group).limit(LIMIT).get()).docs));
      }
      return out;
    },

    async pendingByApprover(collegeId, uid) {
      return fromSnap((await passes(collegeId).where("status", "==", "PENDING").where("approverUids", "array-contains", uid).limit(LIMIT).get()).docs);
    },

    async create(collegeId, pass) {
      const lock = lockRef(collegeId, pass);
      await db.runTransaction(async (tx) => {
        if ((await tx.get(lock)).exists) throw new GatePassError("CONFLICT", "You already have a gate pass request for today.");
        tx.set(lock, { passId: pass.id, studentId: pass.studentId, passDate: pass.passDate });
        tx.set(passes(collegeId).doc(pass.id), clean(pass));
      });
    },

    async update(collegeId, id, mutate: (current: GatePass) => UpdateOutcome) {
      const ref = passes(collegeId).doc(id);
      // Periods an APPROVED pass gives back with this decision (a part-way withdrawal or revoke), for the clean-up below.
      let freed: number[] = [];
      const result = await db.runTransaction(async (tx) => {
        freed = [];
        const snap = await tx.get(ref);
        if (!snap.exists) throw new GatePassError("NOT_FOUND", "Gate pass not found. It may have been deleted.");
        const current = snap.data() as GatePass;
        const { next, assignPassNumber, lock } = mutate(current);
        if (lock && current.status === "APPROVED" && current.periods?.length) {
          freed = current.periods.map((p) => p.period).filter((n) => !lock.includes(n));
        }
        // A lock with nobody to write it would approve a pass and leave attendance unprotected: refuse the whole decision.
        if (lock && !lockWriter) throw new Error("gate pass attendance lock writer is not configured");
        const saved: GatePass = { ...next, version: current.version + 1 };
        // Reads come before writes: the counter is read now, written below.
        if (assignPassNumber) {
          const counter = col(collegeId, "gatePassCounters").doc(compactDate(saved.passDate));
          const count = ((await tx.get(counter)).data() as { count?: number } | undefined)?.count ?? 0;
          saved.passNumber = formatPassNumber(saved.passDate, count + 1);
          tx.set(counter, { count: count + 1 });
        }
        tx.set(ref, clean(saved));
        if (!holdsDayLock(saved.status)) tx.delete(lockRef(collegeId, saved));
        // The decision and its attendance lock commit together or not at all (one extra write, on the day's on-duty document).
        if (lock && lockWriter) lockWriter.set(tx, collegeId, { passId: saved.id, passDate: saved.passDate, studentId: saved.studentId, periods: lock });
        return saved;
      });
      // A period of a block that was already opened for marking (a continuous lab is opened together, so its later
      // periods can exist before they start) carries the lock in its own entries: give those back too. Best effort - the
      // decision is already saved - and it costs nothing unless periods were actually freed.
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
