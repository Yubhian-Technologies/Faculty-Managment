import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { MAX_FACULTY_PER_SUBJECT } from "@/lib/teaching/facultyCap";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import type { DraftSlot, TimetableDraft, TimetableSlot } from "@/types";
import { bumpGuards, facultyGuard, lockGuards, sectionGuard } from "@/lib/timetable/guards";
import { draftFacultyIds } from "@/lib/timetable/draftAccess";
import type { SlotIdentity } from "@/lib/timetable/liveSlots";
import { describeCell, findOverlap, type TimedCell, type TimingLookup } from "@/lib/timetable/facultyOverlap";
import { splitCapLifted } from "@/lib/openElectives/splitCap";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import { labDisplayName } from "@/lib/labs/labRules";

// Publishing a draft = replacing a section's GENERATED slots with the draft's.
//
// It used to be: read every slot in the college, check clashes, then delete the
// stale slots and insert the new ones across SEVERAL independent batch commits,
// the draft marked published in the last. A failure part-way left a partial
// timetable (some old slots gone, some new ones missing); and two sections
// publishing at the same moment could both pass the clash check and double-book
// a faculty member. Now it is ONE transaction: it locks the section's guard
// document and each involved faculty member's (lib/timetable/guards.ts), reads
// only what it needs (this section's slots, the involved faculty's slots),
// re-validates, and writes the slots, the deletions and the draft's new status
// together - all of it or none of it, and any other publish touching the same
// faculty runs before or after it, never alongside.
//
// New slots get deterministic ids (section + session + semester + cell +
// assignment), so republishing an unchanged cell reuses its slot id - anything
// that refers to a slot by id (a leave substitution's timetableSlotId) keeps
// pointing at it - and re-running a publish is idempotent.

export type PublishOutcome =
  | { ok: true; published: number; replaced: number; droppedStaleAssignments: number; droppedSubjects: string[]; slotIds: string[] }
  | { ok: false; status: number; error: string; issues?: string[]; code?: "FACULTY_OVERLAP"; warning?: true };

export interface PublishInput {
  db: Firestore;
  collegeId: string;
  draftId: string;
  section: { id: string; department: string; courseId: string; year: number };
  semester: number | null;
  currentAcademicYear: string;
  /** Whether ANOTHER section's slot is part of the live timetable (its own course-year's semester + session). */
  isLiveSlot: (slot: SlotIdentity) => boolean;
  /** Optional timing resolver; when provided without `confirmOverlap`, warns on wall-clock overlaps across sections. */
  timingLookup?: TimingLookup;
  confirmOverlap?: boolean;
  publishedByName: string;
  writer: string;
  /** "w.e.f" date (YYYY-MM-DD) printed on the timetable; stored on the slots and the draft. */
  effectiveDate?: string;
}

// A transaction holds at most 500 writes; leave room for the guards and draft.
export const MAX_PUBLISH_WRITES = 450;

const safeIdPart = (v: string | number | null) => String(v ?? "all").replace(/[^A-Za-z0-9_-]/g, "_");

export function publishedSlotId(
  sectionId: string, academicYear: string, semester: number | null, s: Pick<DraftSlot, "day" | "periodNumber" | "assignmentId">
): string {
  return ["pub", sectionId, academicYear, semester, s.day, s.periodNumber, s.assignmentId].map(safeIdPart).join("_");
}

const cellOf = (day: string, period: number) => `${day}:${period}`;

async function publishSectionDraftUnwrapped(input: PublishInput): Promise<PublishOutcome> {
  const { db, collegeId, section, semester, currentAcademicYear } = input;
  const collegeRef = db.collection("colleges").doc(collegeId);
  const slotsCol = collegeRef.collection("timetableSlots");
  const draftRef = collegeRef.collection("timetableDrafts").doc(input.draftId);

  return db.runTransaction(async (tx): Promise<PublishOutcome> => {
    // The draft is read first - the faculty involved are only known from it,
    // and each of their guards has to be locked before anything is decided.
    // Reading it also locks it: a hand edit landing mid-publish makes one of
    // the two retry rather than letting a half-old draft through.
    const draftSnap = await tx.get(draftRef);
    if (!draftSnap.exists) return { ok: false, status: 404, error: "No draft to publish" };
    const draft = { id: draftSnap.id, ...draftSnap.data() } as TimetableDraft;
    if (!draft.slots?.length) return { ok: false, status: 400, error: "This draft has no slots to publish" };

    const guards = [
      sectionGuard(db, collegeId, section.id),
      ...draftFacultyIds(draft.slots).map((f) => facultyGuard(db, collegeId, f)),
    ];
    await lockGuards(tx, guards);

    const [assignmentsSnap, ownSlotsSnap] = await Promise.all([
      tx.get(collegeRef.collection("teachingAssignments").where("sectionId", "==", section.id)),
      tx.get(slotsCol.where("sectionId", "==", section.id)),
    ]);

    // A draft can carry placements for a TeachingAssignment that's since been
    // deleted (assignment deletion cascades live timetableSlots but has no
    // way to reach back into an in-progress, unpublished draft's own slots
    // array) - publishing those anyway would put a faculty/subject pairing
    // the HOD believed was removed back onto the live timetable. Drop them
    // here, the one place every draft->live transition goes through,
    // regardless of how the draft ended up stale.
    // An elective batch's periods are placed pinned, once for every section (timetable-slots POST) and carry the
    // elective tags attendance reads - the draft never owns them, so a placement of one here (an old draft, or a slot
    // adopted by an earlier "unlock") is left out and the live, tagged slot is kept as it is.
    const electiveAssignmentIds = new Set(
      assignmentsSnap.docs.filter((d) => !!d.get("electiveGroupId") && !!d.get("electiveBatch")).map((d) => d.id),
    );
    const validAssignmentIds = new Set(assignmentsSnap.docs.map((d) => d.id).filter((id) => !electiveAssignmentIds.has(id)));
    // The same assignment twice in one cell is one placement recorded twice (it would get the
    // same slot id), so keep the first rather than refusing the whole publish over it.
    const seenPlacements = new Set<string>();
    // Named back to the caller: a placement left out here never reaches the published timetable, and
    // "Timetable published" alone would not say so.
    const droppedSubjects = new Set<string>();
    let electiveLeftOut = 0;
    const publishable = draft.slots.filter((s) => {
      if (electiveAssignmentIds.has(s.assignmentId)) {
        electiveLeftOut += 1;
        return false;
      }
      if (!validAssignmentIds.has(s.assignmentId)) {
        droppedSubjects.add(s.subjectName || s.subjectId);
        return false;
      }
      const key = `${cellOf(s.day, s.periodNumber)}:${s.assignmentId}`;
      if (seenPlacements.has(key)) return false;
      seenPlacements.add(key);
      return true;
    });
    const droppedCount = draft.slots.length - publishable.length - electiveLeftOut;
    if (publishable.length === 0) {
      return {
        ok: false, status: 400,
        error: "Every placement in this draft belongs to a teaching assignment that's since been removed. Discard the draft and rebuild it.",
      };
    }

    // This section's own slots in the live timetable.
    const own = ownSlotsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as object) }) as TimetableSlot)
      .filter((s) => input.isLiveSlot(s));
    // An elective batch's slot is never the draft's to replace, even one an earlier "unlock" marked GENERATED.
    const isElectiveSlot = (s: TimetableSlot) => !!s.electiveGroupId && !!s.electiveBatch;
    const stale = own.filter((s) => s.source === "GENERATED" && !isElectiveSlot(s));
    // Slots written before `source` existed are manual by definition.
    // A CRT overlay shares its cell with the subject on purpose - it is neither pinned nor replaced.
    const pinned = own.filter((s) => (s.source !== "GENERATED" || isElectiveSlot(s)) && !isOverlaySlot(s));

    // ── Re-validate the section's cells (F-23) ──────────────────────────────
    const issues: string[] = [];
    const pinnedCells = new Set(pinned.map((s) => cellOf(s.day, s.periodNumber)));
    const byCell = new Map<string, DraftSlot[]>();
    for (const s of publishable) {
      const k = cellOf(s.day, s.periodNumber);
      byCell.set(k, [...(byCell.get(k) ?? []), s]);
    }
    for (const [cell, inCell] of byCell) {
      const [day, period] = cell.split(":");
      if (pinnedCells.has(cell)) {
        issues.push(`${day} period ${period} now holds a pinned slot, so the draft's placement there can't be published. Regenerate this timetable.`);
      } else if (inCell.length > 1) {
        // Several faculty of ONE subject may share the cell (co-teaching, any subject type); two
        // different subjects (any type) may share it, capped at exactly two, or ANY NUMBER of
        // subjects once one of them is non-teaching (Counselling, Mentoring, NSS, ...) -
        // a non-teaching session splits freely with anything, uncapped.
        const bySubject = new Map<string, DraftSlot[]>();
        for (const s of inCell) bySubject.set(s.subjectId, [...(bySubject.get(s.subjectId) ?? []), s]);
        const subjects = Array.from(bySubject.values());
        const capOf = (s: DraftSlot) => ({ type: s.subjectType, category: s.subjectCategory });
        const involvesNonTeaching = splitCapLifted(capOf(inCell[0]), inCell.slice(1).map(capOf));
        const tooManyFaculty = subjects.some((g) => g.length > MAX_FACULTY_PER_SUBJECT);
        const overSubjectCap = !involvesNonTeaching && subjects.length > 2;
        if (tooManyFaculty || overSubjectCap) {
          issues.push(`${day} period ${period} has ${subjects.length} subjects in it - only two subjects may share a period, unless one is non-teaching (each with its faculty), or several faculty of the same subject. Regenerate this timetable.`);
        }
      }
    }

    // Check wall-clock faculty overlap across OTHER sections unless the user already confirmed the warning.
    if (input.timingLookup && !input.confirmOverlap) {
      const pubFacultyIds = draftFacultyIds(publishable);
      const facultySnaps = await Promise.all(pubFacultyIds.map((fId) => tx.get(slotsCol.where("facultyId", "==", fId))));
      const otherByFaculty = new Map<string, (TimetableSlot & { id: string })[]>();
      pubFacultyIds.forEach((fId, idx) => {
        otherByFaculty.set(
          fId,
          facultySnaps[idx].docs
            .map((d) => ({ id: d.id, ...(d.data() as object) }) as TimetableSlot & { id: string })
            .filter((s) => s.sectionId !== section.id && input.isLiveSlot(s) && !isOverlaySlot(s as { kind?: string })),
        );
      });
      const overlapIssues: string[] = [];
      for (const s of publishable) {
        const candidate: TimedCell = { day: s.day, periodNumber: s.periodNumber, courseId: section.courseId, year: Number(section.year) };
        // A period tied to Mid 1 and one tied to Mid 2 never run in the same weeks, so the same faculty may hold both at one
        // time (a faculty member free after Mid 1 takes another class in that hour). Anything else overlaps as before.
        const others = (otherByFaculty.get(s.facultyId) ?? []).filter((o) => !(s.midScope != null && o.midScope != null && s.midScope !== o.midScope));
        const clash = findOverlap(candidate, others, input.timingLookup);
        if (clash) {
          overlapIssues.push(`${s.facultyName || s.facultyId}: overlaps existing class at ${describeCell(clash, input.timingLookup)} (${describeCell(candidate, input.timingLookup)}).`);
        }
      }
      if (overlapIssues.length > 0) {
        return {
          ok: false,
          status: 409,
          warning: true,
          code: "FACULTY_OVERLAP",
          error: "Some faculty have overlapping class timings in other sections. Publish anyway?",
          issues: [...new Set(overlapIssues)],
        };
      }
    }

    if (issues.length > 0) {
      return { ok: false, status: 409, error: "Conflicts appeared since this draft was generated", issues: [...new Set(issues)] };
    }

    // ── Write: new slots, the stale ones they replace, the draft's status ────
    const newIds = publishable.map((s) => publishedSlotId(section.id, currentAcademicYear, semester, s));
    if (new Set(newIds).size !== newIds.length) {
      return { ok: false, status: 400, error: "This draft places the same subject twice in one period. Regenerate this timetable." };
    }
    const keep = new Set(newIds);
    const toDelete = stale.filter((s) => !keep.has(s.id));

    // A placement may name a lab (flexible-cell dialog). The draft keeps only the id; the lab's CURRENT name is read
    // here, so a lab renamed while the draft was open publishes under its new name. A lab that no longer exists
    // is dropped from the placement rather than failing the publish. All reads stay ahead of the writes below.
    const labIds = Array.from(new Set(publishable.map((s) => s.labId).filter((id): id is string => !!id)));
    const labDisplay = new Map<string, string>();
    if (labIds.length > 0) {
      const labSnaps = await tx.getAll(...labIds.map((id) => collegeRef.collection("labs").doc(id)));
      for (const l of labSnaps) {
        if (l.exists) labDisplay.set(l.id, labDisplayName(l.data() as { name: string; roomCode?: string }));
      }
    }
    const writes = publishable.length + toDelete.length + 1 + guards.length;
    if (writes > MAX_PUBLISH_WRITES) {
      return {
        ok: false, status: 400,
        error: `This timetable has too many placements (${publishable.length}) to publish in one go. Split it across fewer periods and try again.`,
      };
    }

    const now = FieldValue.serverTimestamp();
    for (const s of toDelete) tx.delete(slotsCol.doc(s.id));
    publishable.forEach((s, i) => {
      tx.set(slotsCol.doc(newIds[i]), {
        collegeId,
        department: section.department,
        assignmentId: s.assignmentId,
        facultyId: s.facultyId,
        facultyName: s.facultyName,
        courseId: section.courseId,
        year: Number(section.year),
        sectionId: section.id,
        subjectId: s.subjectId,
        subjectName: s.subjectName,
        day: s.day,
        periodNumber: s.periodNumber,
        source: "GENERATED",
        isPinned: false,
        semester,
        academicYear: currentAcademicYear,
        ...(input.effectiveDate ? { effectiveDate: input.effectiveDate } : {}),
        ...(s.mergeWithNext ? { mergeWithNext: true } : {}),
        ...(s.displayCode ? { displayCode: s.displayCode } : {}),
        // Flexible-cell fields (lab batch, pinned batch, mid scope) ride along; absent on every ordinary period.
        ...(s.labBatch ? { labBatch: s.labBatch } : {}),
        ...(s.batchPinned ? { batchPinned: true } : {}),
        ...(s.midScope != null ? { midScope: s.midScope } : {}),
        // The lab, when the placement named one that still exists: `classroom` carries its display name so every
        // timetable view shows it with no other change (see TimetableSlot.labId).
        ...(s.labId && labDisplay.has(s.labId) ? { labId: s.labId, classroom: labDisplay.get(s.labId) } : {}),
        createdAt: now,
        updatedAt: now,
      });
    });
    tx.update(draftRef, {
      ...(input.effectiveDate ? { effectiveDate: input.effectiveDate } : {}),
      status: "PUBLISHED",
      semester,
      academicYear: currentAcademicYear,
      publishedAt: now,
      publishedByName: input.publishedByName,
      facultyIds: draftFacultyIds(draft.slots),
    });
    bumpGuards(tx, guards, input.writer);

    return { ok: true, published: publishable.length, replaced: stale.length, droppedStaleAssignments: droppedCount, droppedSubjects: [...droppedSubjects], slotIds: newIds };
  });
}

/** Moves / removes timetable slots of faculty: their cached slot lists (lib/timetable/facultySlots.ts) are expired once it has saved. */
export async function publishSectionDraft(...args: Parameters<typeof publishSectionDraftUnwrapped>): Promise<Awaited<ReturnType<typeof publishSectionDraftUnwrapped>>> {
  const out = await publishSectionDraftUnwrapped(...args);
  if ((out as { ok?: boolean }).ok) {
    expireFacultySlots(args[0].collegeId);
    const { syncCrtSlots } = await import("@/lib/crt/server");
    await syncCrtSlots(args[0].db, args[0].collegeId, args[0].section.id, { uid: args[0].writer }).catch(() => undefined);
  }
  return out;
}
