import { isOverlaySlot } from "@/lib/timetable/overlay";
import type { Firestore } from "firebase-admin/firestore";
import type { SubjectType, TimetableSlot } from "@/types";
import { activeSlotsOn } from "@/lib/timetable/slotScope";
import { effectiveLabBatch, loadLabBatchModes } from "@/lib/students/labBatchMode";

// Two labs of one section in the same period (Physics lab + Chemistry lab, or one lab shared by two faculty) are
// a batch-wise class: each faculty must mark only their own batch. When the period has no batch (the students were
// never divided, or the timetable period carries no batch), every faculty would get the whole section and the
// period would be counted twice (60 students -> 120). This refuses to open such a period for marking until the
// class in-charge divides the section into lab batches. The same lab shared by several faculty for the whole
// section stays one class: whoever opens it first marks it, a second faculty is refused.

export interface ConcurrentSlot {
  assignmentId: string;
  subjectId: string;
  subjectName: string;
  semester?: number | null;
}

/**
 * The other classes that make marking this period a double count (pure): another assignment's slot in the same
 * section, day and period (same semester when both say), where this class or that one is not a theory class.
 * Empty = no clash. Only consulted when this period has no lab batch.
 */
export function clashingSlots(
  mine: { assignmentId: string; subjectId: string; semester?: number | null },
  others: ConcurrentSlot[],
  typeOf: (subjectId: string) => SubjectType | undefined,
): ConcurrentSlot[] {
  const isLab = (id: string) => {
    const t = typeOf(id);
    return t != null && t !== "THEORY";
  };
  return others.filter((o) =>
    o.assignmentId !== mine.assignmentId
    // The same lab shared by several faculty for the whole section is one class: one of them marks it
    // (a second faculty is stopped by sharedSessionMessage instead).
    && o.subjectId !== mine.subjectId
    && !(mine.semester != null && o.semester != null && mine.semester !== o.semester)
    && (isLab(mine.subjectId) || isLab(o.subjectId)));
}

/** How long an opened-but-unmarked sheet keeps a shared class to its opener; after that a colleague may take it over. */
export const UNTOUCHED_DRAFT_GRACE_MS = 5 * 60 * 1000;

/**
 * A colleague's sheet nobody has marked: still a DRAFT, no student marked, no present count, not saved for
 * `graceMs` (someone just opening the class keeps it a few minutes). It must not keep the class from the person
 * meant to mark it - a co-teacher who only opened the period would lock out the leave substitute / the other
 * co-teacher, and at check-out the class (not SUBMITTED) still counts as unmarked for both.
 */
export function isUntouchedDraft(
  s: { status?: string; presentCount?: number; entries?: { status?: unknown }[]; updatedAt?: { toDate?: () => Date } | Date | null },
  now: Date = new Date(),
  graceMs: number = UNTOUCHED_DRAFT_GRACE_MS,
): boolean {
  if (s.status !== "DRAFT") return false;
  if ((s.presentCount ?? 0) > 0) return false;
  if ((s.entries ?? []).some((e) => e?.status)) return false;
  const at = s.updatedAt instanceof Date ? s.updatedAt : s.updatedAt?.toDate?.();
  return !at || now.getTime() - at.getTime() >= graceMs;
}

/** The same subject's period (whole section, or the same lab batch) already opened by another faculty: marking it again would count it twice. */
export function sharedSessionMessage(subjectName: string, sectionName: string, byName: string): string {
  return `${subjectName || "This class"} for ${sectionName} in this period is already being marked by ${byName || "another faculty member"}. One faculty marks a class the students attend together; if each faculty should mark their own students, the class in-charge divides them on Lab Batches.`;
}

export function labClashMessage(sectionName: string, others: ConcurrentSlot[], inchargeName: string | undefined): string {
  const subjects = [...new Set(others.map((o) => o.subjectName).filter(Boolean))].join(", ");
  const who = inchargeName?.trim()
    ? `The class in-charge (${inchargeName.trim()}) divides the students on Lab Batches`
    : "The class in-charge divides the students on Lab Batches (the HOD sets the class in-charge first)";
  return `Divide this section into lab batches before marking this lab. ${subjects || "Another class"} also runs in this period for ${sectionName}, so marking the whole section would count it twice. ${who}; then, under Labs in the Same Period, chooses which batch goes to which lab in this period. Each lab faculty then marks only their own batch.`;
}

/** Live timetable slots of the section in that day + period, checked against this class. Empty = no clash. */
export async function findLabClash(
  db: Firestore,
  collegeId: string,
  slot: Pick<TimetableSlot, "assignmentId" | "subjectId" | "sectionId" | "day" | "periodNumber"> & { semester?: number | null },
  date: string,
  /** A period handed over (class adjustment / leave substitute teaching their own subject): the giver's slot is not
   *  a second class. */
  handedOverBy?: string,
  /** The handed-over class's subject name (the same class even when two faculty teach it). */
  handedOverSubject?: string,
): Promise<ConcurrentSlot[]> {
  const col = db.collection("colleges").doc(collegeId);
  const snap = await col.collection("timetableSlots")
    .where("sectionId", "==", slot.sectionId)
    .where("day", "==", slot.day)
    .get();
  const inPeriod = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }) as TimetableSlot & { id: string })
    .filter((s) => s.periodNumber === slot.periodNumber && s.assignmentId !== slot.assignmentId && !isOverlaySlot(s));
  // The class handed over is the giver's subject in this period - and the same subject given by the giver's co-teacher
  // (a lab two faculty teach together) is that same class, not a second one.
  // Matched by the giver's id AND by the subject's name: a substitution carries the giver's LOGIN uid while slots carry
  // the faculty record id, so the id alone can miss it.
  const givenName = handedOverSubject?.trim().toLowerCase();
  const isGiven = (s: TimetableSlot) => !!handedOverBy && s.facultyId === handedOverBy || !!givenName && (s.subjectName ?? "").trim().toLowerCase() === givenName;
  const handedOverSubjects = new Set(inPeriod.filter(isGiven).map((s) => s.subjectId));
  const samePeriod = inPeriod.filter((s) => !(isGiven(s) || (handedOverSubjects.size > 0 && handedOverSubjects.has(s.subjectId))));
  if (samePeriod.length === 0) return [];
  const live = await activeSlotsOn(db, collegeId, samePeriod, date);
  if (live.length === 0) return [];
  const ids = [...new Set([slot.subjectId, ...live.map((s) => s.subjectId)].filter(Boolean))];
  const subjects = await db.getAll(...ids.map((id) => col.collection("subjects").doc(id)));
  const types = new Map(subjects.map((s) => [s.id, s.get("type") as SubjectType | undefined]));
  return clashingSlots(
    { assignmentId: slot.assignmentId, subjectId: slot.subjectId, semester: slot.semester },
    live.map((s) => ({ assignmentId: s.assignmentId, subjectId: s.subjectId, subjectName: s.subjectName, semester: s.semester })),
    (id) => types.get(id),
  );
}

export interface SharedSessionInfo {
  assignmentId: string;
  subjectId: string;
  sectionId?: string;
  periodNumber: number;
  labBatch?: string | null;
  electiveBatch?: string | null;
  status?: string;
  facultyName?: string;
}

type CounsellingCoverPeriod = { slot: { sectionId?: string; periodNumber: number; counsellorUid?: string }; attendanceOnly?: boolean };

export const classKey = (s: { sectionId?: string; periodNumber: number }) => `${s.sectionId}_${s.periodNumber}`;

/**
 * The section + periods (classKey) where this person covers a colleague's counselling that day. There each
 * counsellor's students are their own class, so neither the covered sheet nor the person's own counselling one may
 * be taken for another counsellor's (no "already submitted by a colleague").
 */
export function coveredCounsellingKeys(periods: CounsellingCoverPeriod[]): Set<string> {
  return new Set(periods.filter((p) => p.attendanceOnly && p.slot.counsellorUid).map((p) => classKey(p.slot)));
}

/**
 * Finds whether another faculty's assignment already submitted attendance for
 * the same class (sectionId + periodNumber + subjectId + labBatch) on the same
 * date. Matches the exact rule in POST /api/college/student-attendance.
 */
export function findSharedSubmittedSession(
  slot: { assignmentId: string; subjectId: string; sectionId?: string; periodNumber: number; labBatch?: string | null; electiveBatch?: string | null },
  submittedForSectionDate: SharedSessionInfo[],
): SharedSessionInfo | undefined {
  if (!slot.sectionId) return undefined;
  const wantBatch = String(slot.labBatch ?? "").trim().toLowerCase();
  const wantElective = String(slot.electiveBatch ?? "").trim().toLowerCase();
  return submittedForSectionDate.find(
    (s) =>
      s.status === "SUBMITTED" &&
      s.sectionId === slot.sectionId &&
      s.periodNumber === slot.periodNumber &&
      s.assignmentId !== slot.assignmentId &&
      s.subjectId === slot.subjectId &&
      String(s.labBatch ?? "").trim().toLowerCase() === wantBatch &&
      String(s.electiveBatch ?? "").trim().toLowerCase() === wantElective,
  );
}

/** Loads SUBMITTED session summaries for the given sections on one date (uses the status+sectionId+date index). */
export async function loadSubmittedForSectionsOnDate(
  db: Firestore,
  collegeId: string,
  sectionIds: string[],
  date: string,
): Promise<SharedSessionInfo[]> {
  const unique = [...new Set(sectionIds.filter(Boolean))];
  if (unique.length === 0) return [];
  const col = db.collection("colleges").doc(collegeId).collection("studentAttendance");
  const snaps = await Promise.all(
    unique.map((sectionId) =>
      col
        .where("sectionId", "==", sectionId)
        .where("date", "==", date)
        .where("status", "==", "SUBMITTED")
        .select("assignmentId", "sectionId", "periodNumber", "subjectId", "labBatch", "electiveBatch", "status", "facultyName")
        .get(),
    ),
  );
  return snaps.flatMap((snap) => snap.docs.map((d) => d.data() as SharedSessionInfo));
}

type CompletionSlot = Pick<TimetableSlot, "assignmentId" | "subjectId" | "sectionId" | "periodNumber" | "labBatch" | "facultyId" | "batchPinned" | "day"> & {
  counsellorUid?: string;
  kind?: TimetableSlot["kind"];
  electiveBatch?: string | null;
};

/**
 * For the "not posted" surfaces (Attendance Completion, Edit Attendance, Faculty Not Posted, the reminder sweep):
 * per period of one faculty member's day, the colleague's SUBMITTED session that already marked that class, else
 * undefined. A period they posted themselves, a counselling period (each counsellor marks their own students) and a
 * CRT period never match. Reads nothing when there is nothing left to look up.
 * `cache` (section + date) can be shared by several faculty of one request.
 */
export async function findColleagueMarks(
  db: Firestore,
  collegeId: string,
  date: string,
  periods: readonly { slot: CompletionSlot }[],
  ownSubmitted: readonly boolean[],
  cache: Map<string, Promise<SharedSessionInfo[]>> = new Map(),
): Promise<(SharedSessionInfo | undefined)[]> {
  const open = periods.map(({ slot }, i) => !ownSubmitted[i] && !!slot.sectionId && !slot.counsellorUid && !isOverlaySlot(slot));
  const slots = periods.filter((_, i) => open[i]).map((p) => p.slot);
  if (slots.length === 0) return periods.map(() => undefined);
  const load = (sectionId: string) => {
    const key = `${sectionId}_${date}`;
    let hit = cache.get(key);
    if (!hit) cache.set(key, (hit = loadSubmittedForSectionsOnDate(db, collegeId, [sectionId], date)));
    return hit;
  };
  const submitted = (await Promise.all([...new Set(slots.map((x) => x.sectionId!))].map(load))).flat();
  if (submitted.length === 0) return periods.map(() => undefined);
  const modes = await loadLabBatchModes(db, collegeId, slots.map((x) => ({ sectionId: x.sectionId, subjectId: x.subjectId })));
  return periods.map(({ slot }, i) => open[i]
    ? findSharedSubmittedSession({ ...slot, labBatch: effectiveLabBatch(slot.labBatch, modes, slot.sectionId, slot.subjectId, slot.facultyId, slot.batchPinned, slot) ?? null }, submitted)
    : undefined);
}
