import { GatePassError } from "./errors";
import type { ApproverDirectory, AuditEntry, AuditSink, Clock, GatePassStore, Notifier, Recipient, UpdateOutcome } from "./ports";
import { blocksNewPass, expireIfDue, formatPassNumber, holdsDayLock } from "./rules";
import type { GatePass, GatePassAction, GatePassPeriod, GatePassStatus, StudentView } from "./types";

// In-memory versions of the ports, used by tests only. They behave like the Firestore
// ones: same slot rule, same pass numbering, same "the stored copy is what gets checked",
// and the same "a decision and its attendance lock happen together".

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const key = (collegeId: string, id: string) => `${collegeId}/${id}`;

export class MemoryGatePassStore implements GatePassStore {
  readonly passes = new Map<string, GatePass>();
  private readonly locks = new Map<string, string>(); // slot -> pass id
  private readonly counters = new Map<string, number>();
  /** The attendance lock the store applied, per pass id: the locked period numbers (a pass with none is absent). */
  readonly attendanceLocks = new Map<string, number[]>();

  async get(collegeId: string, id: string) { const p = this.passes.get(key(collegeId, id)); return p ? copy(p) : null; }

  private all(collegeId: string) { return [...this.passes.values()].filter((p) => p.collegeId === collegeId).map(copy); }
  async listByStudent(collegeId: string, studentUid: string) { return this.all(collegeId).filter((p) => p.studentUid === studentUid); }
  async listByStudentOn(collegeId: string, studentUid: string, dates: string[]) {
    return this.all(collegeId).filter((p) => p.studentUid === studentUid && dates.includes(p.passDate));
  }
  async slotHolder(collegeId: string, studentId: string, passDate: string) {
    const id = this.locks.get(this.lockKey(collegeId, { studentId, passDate }));
    return id ? this.get(collegeId, id) : null;
  }
  async listByDepartments(collegeId: string, departments: string[], dates: string[]) {
    return this.all(collegeId).filter((p) => departments.includes(p.department) && dates.includes(p.passDate));
  }
  async pendingByDepartments(collegeId: string, departments: string[], passDate: string) {
    return this.all(collegeId).filter((p) => p.status === "PENDING" && p.passDate === passDate && departments.includes(p.department));
  }
  async listByApprover(collegeId: string, uid: string, passDate: string, status: GatePassStatus) {
    return this.all(collegeId).filter((p) => p.status === status && p.passDate === passDate && p.approverUids.includes(uid));
  }
  async listByCollege(collegeId: string, from: string, to: string, limit: number) {
    return this.all(collegeId).filter((p) => p.passDate >= from && p.passDate <= to).slice(0, limit);
  }
  async approvedOn(collegeId: string, passDate: string) { return this.all(collegeId).filter((p) => p.status === "APPROVED" && p.passDate === passDate); }
  async pendingBatch(collegeId: string) { return this.all(collegeId).filter((p) => p.status === "PENDING"); }

  private lockKey(collegeId: string, p: Pick<GatePass, "studentId" | "passDate">) { return `${collegeId}/${p.studentId}__${p.passDate}`; }

  async create(collegeId: string, pass: GatePass, now: Date) {
    const lock = this.lockKey(collegeId, pass);
    const held = this.passes.get(key(collegeId, this.locks.get(lock) ?? ""));
    if (held && blocksNewPass(held, now)) throw new GatePassError("CONFLICT", "You already have a gate pass request for today.");
    const due = held ? expireIfDue(held, now) : null;
    const expired = held && due ? { ...due, version: held.version + 1 } : null;
    if (expired) this.passes.set(key(collegeId, expired.id), copy(expired));
    this.locks.set(lock, pass.id);
    this.passes.set(key(collegeId, pass.id), copy(pass));
    return { expired: expired ? copy(expired) : null };
  }

  async update(collegeId: string, id: string, mutate: (current: GatePass) => UpdateOutcome) {
    const current = this.passes.get(key(collegeId, id));
    if (!current) throw new GatePassError("NOT_FOUND", "Gate pass not found. It may have been deleted.");
    const { next, assignPassNumber, lock } = mutate(copy(current));
    const saved: GatePass = { ...next, version: current.version + 1 };
    if (assignPassNumber) {
      const ck = `${collegeId}/${saved.passDate}`;
      const count = (this.counters.get(ck) ?? 0) + 1;
      this.counters.set(ck, count);
      saved.passNumber = formatPassNumber(saved.passDate, count);
    }
    this.passes.set(key(collegeId, id), copy(saved));
    const slot = this.lockKey(collegeId, saved);
    if (!holdsDayLock(saved.status) && this.locks.get(slot) === saved.id) this.locks.delete(slot);
    if (lock) { if (lock.length) this.attendanceLocks.set(saved.id, [...lock]); else this.attendanceLocks.delete(saved.id); }
    return copy(saved);
  }
}

/** Eight 50-minute periods from 09:00 with a break after the fourth: 09:00, 09:50, 10:40, 11:30 | 13:00, 13:50, 14:40, 15:30. */
export const DEFAULT_PERIODS: GatePassPeriod[] = [
  { period: 1, startTime: "09:00", endTime: "09:50" }, { period: 2, startTime: "09:50", endTime: "10:40" },
  { period: 3, startTime: "10:40", endTime: "11:30" }, { period: 4, startTime: "11:30", endTime: "12:20" },
  { period: 5, startTime: "13:00", endTime: "13:50" }, { period: 6, startTime: "13:50", endTime: "14:40" },
  { period: 7, startTime: "14:40", endTime: "15:30" }, { period: 8, startTime: "15:30", endTime: "16:20" },
];

export interface FakeDirectoryData {
  students?: StudentView[];
  /** student department -> the section owner (department + in-charge login uid) */
  sections?: Record<string, { department: string; inchargeUid?: string }>;
  hods?: Record<string, string[]>; // department -> HOD login uids
  classDay?: boolean;
  /** The class's periods; omitted = DEFAULT_PERIODS, null = no timing set. */
  periods?: GatePassPeriod[] | null;
  /** student id -> periods an approved Student Permission covers. */
  permitted?: Record<string, number[]>;
}

/** A directory over plain data; `heads` / `editableDepartments` follow `hods`. */
export class MemoryDirectory implements ApproverDirectory {
  constructor(public data: FakeDirectoryData = {}) {}
  async studentByUid(_c: string, uid: string) { return this.data.students?.find((s) => s.uid === uid) ?? null; }
  async ownerOfSection(_c: string, s: StudentView) { return this.data.sections?.[s.department] ?? { department: s.department }; }
  async hodUidsOf(_c: string, department: string) { return this.data.hods?.[department] ?? []; }
  async heads(_c: string, uid: string, department: string) { return (this.data.hods?.[department] ?? []).includes(uid); }
  async editableDepartments(_c: string, uid: string) { return Object.entries(this.data.hods ?? {}).filter(([, uids]) => uids.includes(uid)).map(([d]) => d); }
  async isClassDay() { return this.data.classDay ?? true; }
  async periodTimings() { return this.data.periods === undefined ? DEFAULT_PERIODS : this.data.periods; }
  async permittedPeriods(_c: string, _d: string, studentId: string, periods: readonly number[]) {
    return periods.filter((p) => this.data.permitted?.[studentId]?.includes(p));
  }
}

export class RecordingNotifier implements Notifier {
  raised: { pass: GatePass; recipients: Recipient[] }[] = [];
  decided: { pass: GatePass; action: GatePassAction }[] = [];
  withdrawn: { pass: GatePass; recipients: Recipient[] }[] = [];
  expired: GatePass[] = [];
  retimed: GatePass[] = [];
  fail = false;
  async passRaised(pass: GatePass, recipients: Recipient[]) { if (this.fail) throw new Error("notifier down"); this.raised.push({ pass, recipients }); }
  async passDecided(pass: GatePass, action: GatePassAction) { if (this.fail) throw new Error("notifier down"); this.decided.push({ pass, action }); }
  async passWithdrawn(pass: GatePass, recipients: Recipient[]) { if (this.fail) throw new Error("notifier down"); this.withdrawn.push({ pass, recipients }); }
  async passRetimed(pass: GatePass) { if (this.fail) throw new Error("notifier down"); this.retimed.push(pass); }
  async passExpired(pass: GatePass) { if (this.fail) throw new Error("notifier down"); this.expired.push(pass); }
}

export class RecordingAudit implements AuditSink {
  entries: AuditEntry[] = [];
  async record(_collegeId: string, entry: AuditEntry) { this.entries.push(entry); }
}

export class FixedClock implements Clock {
  constructor(public at: Date) {}
  now() { return this.at; }
}
