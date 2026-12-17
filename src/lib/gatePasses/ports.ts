import type { GatePass, GatePassAction, GatePassCapacity, GatePassPeriod, StudentView } from "./types";

// The seams that keep the use-cases free of Firestore. Each has a Firestore version
// (firestoreStore.ts, directory.ts, notifications.ts, wiring.ts) and an in-memory one for tests.

/** Read side of the store - queries.ts depends on this only. */
export interface GatePassReader {
  get(collegeId: string, id: string): Promise<GatePass | null>;
  listByStudent(collegeId: string, studentUid: string): Promise<GatePass[]>;
  /** Passes of these departments dated on any of `dates` (every status). */
  listByDepartments(collegeId: string, departments: string[], dates: string[]): Promise<GatePass[]>;
  pendingByDepartments(collegeId: string, departments: string[]): Promise<GatePass[]>;
  pendingByApprover(collegeId: string, uid: string): Promise<GatePass[]>;
}

/**
 * `lock`: the periods of the pass's day that must be locked ABSENT on the student's attendance once this update commits
 * (the pass's own coverage is REPLACED by exactly this list; [] removes it; undefined leaves attendance alone).
 */
export interface UpdateOutcome { next: GatePass; assignPassNumber?: boolean; lock?: number[] }

export interface GatePassStore extends GatePassReader {
  /** Saves a new PENDING pass and claims the student's slot for the day, atomically. Throws CONFLICT when the slot is taken. */
  create(collegeId: string, pass: GatePass): Promise<void>;
  /**
   * Atomic read-modify-write. `mutate` receives the stored pass and returns the next one (it may throw to refuse); it is
   * pure, because the store may run it again. The store bumps `version`, assigns the pass number when asked, frees the
   * student's slot once the pass is no longer PENDING or APPROVED, and applies `lock` in the SAME transaction - so a
   * decision and its attendance lock either both happen or neither does.
   */
  update(collegeId: string, id: string, mutate: (current: GatePass) => UpdateOutcome): Promise<GatePass>;
}

export interface ApproverDirectory {
  studentByUid(collegeId: string, uid: string): Promise<StudentView | null>;
  /** The department that owns the student's section, that section's class in-charge as a LOGIN uid (when one exists), and its course id. */
  ownerOfSection(collegeId: string, student: StudentView): Promise<{ department: string; inchargeUid?: string; courseId?: string }>;
  /** The HODs to tell: with a year, those of the department that owns that year (a shared first year has its own). */
  hodUidsOf(collegeId: string, department: string, year?: number, courseId?: string): Promise<string[]>;
  /** Does this login head `department` right now - and, with a year, that year of it? */
  heads(collegeId: string, uid: string, department: string, year?: number): Promise<boolean>;
  /** The departments this HOD login may decide for. */
  editableDepartments(collegeId: string, uid: string): Promise<string[]>;
  /** Are classes held on `date` for this student's class (holidays set for some years / branches count)? */
  isClassDay(collegeId: string, date: string, student: StudentView): Promise<boolean>;
  /** The class's periods with their clock ranges (the course-year timing), or null when none are set. */
  periodTimings(collegeId: string, courseId: string | undefined, year: number): Promise<GatePassPeriod[] | null>;
}

export interface Recipient { uid: string; capacity: GatePassCapacity }

/** Best effort: an implementation must never throw into a decision that already happened. */
export interface Notifier {
  passRaised(pass: GatePass, recipients: Recipient[]): Promise<void>;
  passDecided(pass: GatePass, action: GatePassAction): Promise<void>;
}

export interface AuditEntry { action: string; performedBy: string; performedByName: string; targetId: string; details: Record<string, unknown> }
export interface AuditSink { record(collegeId: string, entry: AuditEntry): Promise<void> }

export interface Clock { now(): Date }

export interface GatePassDeps {
  store: GatePassStore;
  directory: ApproverDirectory;
  notifier: Notifier;
  audit: AuditSink;
  clock: Clock;
}
