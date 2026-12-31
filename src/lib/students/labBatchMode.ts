import type { Firestore } from "firebase-admin/firestore";
import type { SectionLabBatchSetting } from "@/types";

// Per section and lab (PRACTICAL subject) there are exactly TWO states - see SectionLabBatchSetting:
//   - "no batch" (batchWise false) - the DEFAULT, and what a lab with no saved setting is: the lab's periods
//     ignore their batch label - whole-section roster, visible to every student.
//   - batch-wise (true): each of the lab's faculty can be given one batch
//     (Faculty A -> Batch 1, Faculty B -> Batch 2); that faculty's periods use it.
// (There used to be a third "as scheduled" state - no setting = follow the timetable period's own label. It is gone;
// scripts/set-unset-labs-no-batch.mjs writes the saved No batch for labs that never had a document.)

export const LAB_BATCH_SETTINGS = "sectionLabBatchSettings";

/** A lab = a PRACTICAL subject, the kind that has lab batches. */
export const isLabSubjectType = (type: unknown) => type === "PRACTICAL";

export const labBatchSettingId = (sectionId: string, subjectId: string) => `${sectionId}_${subjectId}`;

export const normalizeBatch = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

/** A faculty -> batch mapping without the faculty who were on `label` (a deleted batch). Same object if none were. */
export function withoutBatch(batchByFaculty: Record<string, string>, label: string): Record<string, string> {
  const key = normalizeBatch(label);
  const kept = Object.entries(batchByFaculty).filter(([, b]) => normalizeBatch(b) !== key);
  return kept.length === Object.keys(batchByFaculty).length ? batchByFaculty : Object.fromEntries(kept);
}

export interface LabBatchMode {
  batchWise: boolean;
  /** facultyMembers doc id -> batch label. */
  batchByFaculty: Record<string, string>;
  /** labPeriodKey(day, period) -> the batch this lab takes in that period (two labs side by side). */
  batchByPeriod?: Record<string, string>;
  /** labPeriodKey(day, period) -> facultyMembers doc id -> the batch that faculty takes (one lab shared by two faculty). */
  batchByPeriodFaculty?: Record<string, Record<string, string>>;
}

/** Key of one timetable period in SectionLabBatchSetting.batchByPeriod. */
export const labPeriodKey = (day: string, periodNumber: number) => `${day}_${periodNumber}`;

/** settingId (`${sectionId}_${subjectId}`) -> its mode. A lab with no setting is absent. */
export type LabBatchModes = Map<string, LabBatchMode>;

/** One saved setting document read as a mode (the single reading every loader of these documents uses). */
export function labBatchModeOf(d: Pick<SectionLabBatchSetting, "batchWise" | "batchByFaculty" | "batchByPeriod" | "batchByPeriodFaculty">): LabBatchMode {
  return {
    batchWise: d.batchWise !== false, batchByFaculty: d.batchByFaculty ?? {},
    ...(d.batchByPeriod ? { batchByPeriod: d.batchByPeriod } : {}),
    ...(d.batchByPeriodFaculty ? { batchByPeriodFaculty: d.batchByPeriodFaculty } : {}),
  };
}

export async function loadLabBatchModes(
  db: Firestore,
  collegeId: string,
  pairs: { sectionId?: string; subjectId?: string }[],
): Promise<LabBatchModes> {
  const ids = Array.from(new Set(
    pairs.filter((p) => p.sectionId && p.subjectId).map((p) => labBatchSettingId(p.sectionId as string, p.subjectId as string)),
  ));
  const out: LabBatchModes = new Map();
  if (ids.length === 0) return out;
  const col = db.collection("colleges").doc(collegeId).collection(LAB_BATCH_SETTINGS);
  const snaps = await db.getAll(...ids.map((id) => col.doc(id)));
  for (const s of snaps) {
    if (!s.exists) continue;
    out.set(s.id, labBatchModeOf(s.data() as SectionLabBatchSetting));
  }
  return out;
}

/** The period the batch is asked for; a slot passes itself, so a taken-over lab names its original faculty. */
export interface LabBatchAt {
  day: string;
  periodNumber: number;
  adjustedFrom?: { fromFacultyId?: string; lab?: boolean } | null;
  handedOverFrom?: { facultyId?: string } | null;
}

/** The faculty whose lab a taken-over slot is: the giver of a lab handed over by Adjust a Class, or the absent faculty
 *  of a leave cover. Null for anyone's own period (their own `facultyId` applies). */
export function labBatchOwnerOf(at: LabBatchAt | undefined): string | null {
  if (at?.adjustedFrom?.lab && at.adjustedFrom.fromFacultyId) return at.adjustedFrom.fromFacultyId;
  if (at?.handedOverFrom?.facultyId) return at.handedOverFrom.facultyId;
  return null;
}

/**
 * The batch a period's roster / visibility should actually use, for the faculty
 * the period belongs to (`facultyId` = the assignment's own faculty, not a
 * substitute): none when its lab is set to "no batch"; the faculty's own batch when
 * the lab is batch-wise and gave them one; else the period's own label. A period whose
 * label was pinned (`pinned`, set by the flexible-cell dialog) always uses its own
 * label, so one faculty can take Batch 1 one day and Batch 2 on another. A batch the class in-charge chose for
 * this very period (`at`, two labs side by side - batchByPeriod) wins over all of these.
 *
 * `at` is usually the slot itself. A slot someone else marks under the original faculty's lab - a lab given away
 * through Adjust a Class (`adjustedFrom.lab`) or a leave cover (`handedOverFrom`) - carries the taker as its
 * `facultyId`; the batch is still the original faculty's (the session is theirs, and the POST judges it by the
 * assignment's faculty), so it is read for them.
 */
export function effectiveLabBatch(
  slotLabBatch: string | null | undefined,
  modes: LabBatchModes,
  sectionId: string | undefined,
  subjectId: string | undefined,
  slotFacultyId?: string,
  pinned?: boolean,
  at?: LabBatchAt,
): string | undefined {
  const facultyId = labBatchOwnerOf(at) ?? slotFacultyId;
  const mode = sectionId && subjectId ? modes.get(labBatchSettingId(sectionId, subjectId)) : undefined;
  const periodKey = at ? labPeriodKey(at.day, at.periodNumber) : undefined;
  // One lab shared by two faculty: this faculty's own batch for this very period wins first.
  // Only while the lab is set to batch wise; switching it to "no batch" stops the split.
  const byFaculty = periodKey && facultyId && mode?.batchWise ? mode.batchByPeriodFaculty?.[periodKey]?.[facultyId] : undefined;
  if (byFaculty) return byFaculty;
  const chosen = periodKey ? mode?.batchByPeriod?.[periodKey] : undefined;
  if (chosen) return chosen;
  if (pinned && slotLabBatch) return slotLabBatch;
  // No batch: the saved No batch, and equally a lab with no saved setting (the default) - the whole section together.
  if (!mode || !mode.batchWise) return undefined;
  const mine = facultyId ? mode.batchByFaculty[facultyId] : undefined;
  return mine || slotLabBatch || undefined;
}
