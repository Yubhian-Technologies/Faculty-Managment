export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { resolveLabForSlot } from "@/lib/labs/labService";
import { NextResponse } from "next/server";
import { subjectBlockKey } from "@/lib/timetable/subjectBlockSize";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadTimetableBasics, loadTimetableContext, type TimetableContext } from "@/lib/timetable/loadContext";
import {
  blockAt, cellKey, checkPlacementAcrossBreak, validatePlacement,
} from "@/lib/timetable/draftPlacement";
import {
  buildSeededDraft, draftFacultyIds, draftRef, inchargeOwnDepartmentNames, isCrossDepartmentLender, loadDraft,
} from "@/lib/timetable/draftAccess";
import { getHodDepartmentScope, ownDepartmentNames } from "@/lib/departments/scope";
import { hodOwnsYear } from "@/lib/departments/hodYear";
import { isTimetableIncharge } from "@/lib/departments/timetableIncharge";
import { MAX_FACULTY_PER_SUBJECT } from "@/lib/teaching/facultyCap";
import { resolveRequestedSemester, draftDocId } from "@/lib/college/semester";
import { describeCell, findOverlap, type TimedCell } from "@/lib/timetable/facultyOverlap";
import type { DayOfWeek, DraftSlot, TimetableDraft } from "@/types";

type Outcome =
  | { ok: true; slots: DraftSlot[]; adjustedNote: string | null }
  | { ok: false; status: number; error: string; code?: "FACULTY_OVERLAP"; warning?: true };

function draftOverlapWarning(
  ctx: Pick<NonNullable<Awaited<ReturnType<typeof loadTimetableContext>>>, "busyTimingCells" | "timingLookup" | "section">,
  facultyId: string,
  facultyName: string,
  day: string,
  startPeriod: number,
  blockSize: number,
): string | null {
  if (!ctx.timingLookup || !ctx.busyTimingCells) return null;
  const others = ctx.busyTimingCells.get(facultyId);
  if (!others?.length) return null;
  for (let i = 0; i < blockSize; i++) {
    const candidate: TimedCell = { day, periodNumber: startPeriod + i, courseId: ctx.section.courseId, year: Number(ctx.section.year) };
    const clash = findOverlap(candidate, others, ctx.timingLookup);
    if (clash) {
      return `${facultyName || "This faculty"} already has another class at ${describeCell(clash, ctx.timingLookup)} (overlaps ${describeCell(candidate, ctx.timingLookup)}). Save anyway?`;
    }
  }
  return null;
}

// Heads-up (never a rejection) when a placement lands on a period the lending
// department marked busy for this faculty.
function declaredBusyNote(
  ctx: { declaredBusyFaculty: Map<string, Set<string>> },
  facultyId: string, facultyName: string, day: string, startPeriod: number, blockSize: number,
): string | null {
  const cells = ctx.declaredBusyFaculty.get(facultyId);
  if (!cells) return null;
  const hit = Array.from({ length: blockSize }, (_, i) => startPeriod + i).filter((p) => cells.has(cellKey(day, p)));
  return hit.length > 0
    ? `${facultyName || "This faculty"} was marked busy by their department at ${day} period${hit.length > 1 ? "s" : ""} ${hit.join(", ")} - placed anyway.`
    : null;
}

// Read, hand-build, hand-edit, or discard the draft for one section.
//
// PATCH carries an `action`:
//   move   - relocate an existing placement (a period, or a whole lab block)
//   add    - place a teaching assignment into an empty cell (manual timetabling)
//   remove - clear a placement
//
// Every hard constraint is re-checked server-side on each action, so a
// hand-built timetable can never end up in a state the generator would refuse
// to produce. POST creates an empty draft, which is how a fully manual
// timetable starts (no generation required).

const sortSlots = (slots: DraftSlot[]) =>
  [...slots].sort((a, b) => (a.day === b.day ? a.periodNumber - b.periodNumber : a.day.localeCompare(b.day)));

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF",
    );
    const { searchParams } = new URL(request.url);
    const sectionId = searchParams.get("sectionId");
    if (!sectionId) return NextResponse.json({ error: "Select a section." }, { status: 400 });
    // Optional - the Timetable editor's own semester picker. Omitted keeps
    // the previous "whatever today's date resolves to" default.
    const semesterParam = searchParams.get("semester");
    const requestedSemester = semesterParam != null ? Number(semesterParam) : null;

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    // Needed regardless of role, to resolve which semester's draft this is
    // (see draftDocId) - not just for the HOD scope check below.
    const sectionSnap = await collegeRef.collection("sections").doc(sectionId).get();
    if (!sectionSnap.exists) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    const section = sectionSnap.data() as { department: string; courseId: string; year: number };

    // A draft is an in-progress, unpublished timetable - unlike the published
    // slots (visible college-wide by design), only the section's own
    // department (or an HOD who owns/manages it) may see or touch it. Checked
    // against the SECTION's department, not just an existing draft's, so this
    // also protects a section that has no draft yet.
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (
        !(await hodOwnsYear(db, session.collegeId, scope, section)) &&
        !(await isCrossDepartmentLender(db, session.collegeId, ownDepartmentNames(scope), sectionId))
      ) {
        return NextResponse.json({ error: "This section is not in your department." }, { status: 403 });
      }
    } else if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
      const ok = await isTimetableIncharge(db, session.collegeId, session.uid, section.courseId, section.year);
      if (!ok) {
        const myNames = await inchargeOwnDepartmentNames(db, session.collegeId, session.uid);
        const lending = await isCrossDepartmentLender(db, session.collegeId, myNames, sectionId);
        if (!lending) {
          return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
        }
      }
    }

    const semesterResult = await resolveRequestedSemester(db, session.collegeId, section.courseId, section.year, requestedSemester);
    if (!semesterResult.ok) {
      return NextResponse.json({ error: semesterResult.error }, { status: 400 });
    }
    const draft = await loadDraft(db, session.collegeId, sectionId, semesterResult.semester);
    return NextResponse.json({ draft });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/timetable/draft GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

/**
 * Starts a draft for hand editing. Normally reached only when no draft exists
 * yet (see hasDraft in the grid page - a draft persists as status PUBLISHED
 * after publish, so its own PATCH/Edit toggle covers the common re-edit case).
 * That still leaves a real gap when a section already has a live, published
 * timetable but its draft doc is gone (e.g. discarded after publishing) - a
 * blank draft would silently drop every previously generated period from
 * view the moment editing starts. So: seed from this section's current
 * GENERATED slots when there are any, instead of starting empty. MANUAL/pinned
 * slots are deliberately left out - they already show up on the grid via
 * ctx.pinnedSlots regardless of draft content, and publish never touches them
 * either (see publish/route.ts).
 */
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF");
    const body = (await readJsonBody(request)) as { sectionId?: string; semester?: number };
    const sectionId = body.sectionId;
    if (!sectionId) return NextResponse.json({ error: "Select a section." }, { status: 400 });

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    // Validated up front (needs courseId/year, which a full loadTimetableContext
    // call would also fetch, but only after doing the heavier college-wide
    // reads below) - the Timetable editor's own semester picker letting the
    // HOD deliberately start a specific semester's draft rather than always
    // whichever one today's date resolves to.
    let requestedSemester: number | null | undefined;
    if (body.semester != null) {
      const sectionSnap = await collegeRef.collection("sections").doc(sectionId).get();
      if (!sectionSnap.exists) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
      const section = sectionSnap.data() as { courseId: string; year: number };
      const semesterResult = await resolveRequestedSemester(db, session.collegeId, section.courseId, section.year, body.semester, undefined, { forWrite: true });
      if (!semesterResult.ok) return NextResponse.json({ error: semesterResult.error }, { status: 400 });
      requestedSemester = semesterResult.semester;
    }

    const ctx = await loadTimetableContext(db, session.collegeId, sectionId, requestedSemester);
    if (!ctx) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    if (!ctx.timing) {
      return NextResponse.json(
        { error: "No period timing is configured for this course year." },
        { status: 409 },
      );
    }

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (
        !(await hodOwnsYear(db, session.collegeId, scope, ctx.section)) &&
        !(await isCrossDepartmentLender(db, session.collegeId, ownDepartmentNames(scope), sectionId))
      ) {
        return NextResponse.json({ error: "This section is not in your department." }, { status: 403 });
      }
    } else if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
      const ok = await isTimetableIncharge(db, session.collegeId, session.uid, ctx.section.courseId, ctx.section.year);
      if (!ok) {
        const myNames = await inchargeOwnDepartmentNames(db, session.collegeId, session.uid);
        const lending = await isCrossDepartmentLender(db, session.collegeId, myNames, sectionId);
        if (!lending) {
          return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
        }
      }
    }

    const draft = await buildSeededDraft(db, session.collegeId, sectionId, ctx, session.email);
    const id = draftDocId(sectionId, ctx.currentSemester);
    await draftRef(db, session.collegeId, sectionId, ctx.currentSemester).set(draft);
    return NextResponse.json({ draft: { ...draft, id, generatedAt: null } });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/timetable/draft POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF");
    const body = (await readJsonBody(request)) as {
      sectionId?: string;
      // "merge" / "unmerge": draw back-to-back periods (fromPeriod..toPeriod on fromDay)
      // of ONE subject as a single cell, or undo that.
      action?: "move" | "add" | "remove" | "merge" | "unmerge" | "assign" | "lab";
      // "assign" only - the attendance-assignee dialog: for the picked cells, who takes `subjectId` (one entry per
      // faculty, each with an optional batch and mid). `assignmentId` above is the first entry's, for the access check.
      subjectId?: string;
      cells?: { day: string; period: number }[];
      entries?: { assignmentId: string; labBatch?: string; midScope?: number | null }[];
      assignmentId?: string;
      fromDay?: string;
      fromPeriod?: number;
      toDay?: string;
      toPeriod?: number;
      semester?: number;
      // "add" only - explicit opt-in for a split period (see validatePlacement's
      // own doc-comment). Ignored for "move"/"remove".
      allowSplit?: boolean;
      // "add" only - place this faculty in a cell that already holds the SAME subject for
      // another of its faculty ("place here with both faculty"). Any subject type.
      coTeach?: boolean;
      // "add" only - which of the subject's short codes (shortCode / altShortCode) this period shows.
      displayCode?: string;
      // "add" only - the flexible-cell dialog's fields (see TimetableSlot.labBatch / batchPinned / midScope):
      // a lab batch for this faculty, whether that batch is pinned over the faculty's default, the mid exam the
      // period is scoped to, and how many continuous periods to place (overrides the subject's own block size).
      labBatch?: string;
      batchPinned?: boolean;
      midScope?: number;
      blockSize?: number;
      // "add": the lab this period is held in (colleges/{id}/labs/{labId}); see TimetableSlot.labId.
      // "lab": the lab for `subjectId`'s periods in the picked `cells` (null / omitted removes the lab).
      labId?: string | null;
      confirmOverlap?: boolean;
    };

    const { sectionId, assignmentId } = body;
    const action = body.action ?? "move";
    if (!sectionId || !assignmentId) {
      return NextResponse.json({ error: "sectionId and assignmentId are required" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    // Same override as POST above - which semester's draft this edit applies to.
    let requestedSemester: number | null | undefined;
    if (body.semester != null) {
      const sectionSnap = await collegeRef.collection("sections").doc(sectionId).get();
      if (!sectionSnap.exists) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
      const section = sectionSnap.data() as { courseId: string; year: number };
      const semesterResult = await resolveRequestedSemester(db, session.collegeId, section.courseId, section.year, body.semester, undefined, { forWrite: true });
      if (!semesterResult.ok) return NextResponse.json({ error: semesterResult.error }, { status: 400 });
      requestedSemester = semesterResult.semester;
    }

    // The flexible-cell fields, checked once up front ("add" only).
    const flexLabBatch = typeof body.labBatch === "string" ? body.labBatch.trim() : "";
    if (action === "add") {
      if (flexLabBatch.length > 40) return NextResponse.json({ error: "A lab batch name can be at most 40 characters" }, { status: 400 });
      if (body.blockSize != null && (!Number.isInteger(body.blockSize) || body.blockSize < 1 || body.blockSize > 8)) {
        return NextResponse.json({ error: "blockSize must be a whole number from 1 to 8" }, { status: 400 });
      }
      if (body.midScope != null) {
        const midCount = ((await collegeRef.collection("examSettings").doc("mid").get()).data() as { midCount?: number } | undefined)?.midCount ?? 0;
        if (!Number.isInteger(body.midScope) || body.midScope < 1 || body.midScope > midCount) {
          return NextResponse.json({ error: midCount > 0 ? `Mid must be a whole number from 1 to ${midCount}` : "The Exam Cell hasn't set up any mid exams yet" }, { status: 400 });
        }
      }
    }

    // The attendance-assignee fields, checked once up front ("assign" only).
    if (action === "assign") {
      const { cells, entries, subjectId } = body;
      if (!subjectId || !Array.isArray(cells) || !Array.isArray(entries) || cells.length < 1 || cells.length > 80 || entries.length < 1 || entries.length > MAX_FACULTY_PER_SUBJECT) {
        return NextResponse.json({ error: `Pick a subject, 1-80 cells and 1-${MAX_FACULTY_PER_SUBJECT} faculty` }, { status: 400 });
      }
      if (cells.some((c) => typeof c?.day !== "string" || !Number.isInteger(c.period)) || new Set(cells.map((c) => cellKey(c.day, c.period))).size !== cells.length) {
        return NextResponse.json({ error: "The picked cells are not valid" }, { status: 400 });
      }
      if (entries.some((e) => typeof e?.assignmentId !== "string" || (e.labBatch != null && (typeof e.labBatch !== "string" || e.labBatch.trim().length > 40)))
        || new Set(entries.map((e) => e.assignmentId)).size !== entries.length) {
        return NextResponse.json({ error: "The picked faculty are not valid" }, { status: 400 });
      }
      if (entries.some((e) => e.midScope != null)) {
        const midCount = ((await collegeRef.collection("examSettings").doc("mid").get()).data() as { midCount?: number } | undefined)?.midCount ?? 0;
        if (entries.some((e) => e.midScope != null && (!Number.isInteger(e.midScope) || e.midScope < 1 || e.midScope > midCount))) {
          return NextResponse.json({ error: midCount > 0 ? `Mid must be a whole number from 1 to ${midCount}` : "The Exam Cell hasn't set up any mid exams yet" }, { status: 400 });
        }
      }
    }

    // Removing, merging and unmerging place nothing, so they need only the section, its timing and the semester - not the
    // subjects, assignments and every other section's slots and drafts that checking a placement reads.
    const placesNothing = action === "remove" || action === "merge" || action === "unmerge";
    const loaded = placesNothing
      ? await loadTimetableBasics(db, session.collegeId, sectionId, requestedSemester)
      : await loadTimetableContext(db, session.collegeId, sectionId, requestedSemester);
    if (!loaded || !loaded.timing) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    // `ctx` is only read by the placing actions (move, add, assign) and the heads-up after them; the three above never reach it.
    const ctx = loaded as TimetableContext;
    if (!(await loadDraft(db, session.collegeId, sectionId, loaded.currentSemester))) return NextResponse.json({ error: "No draft to edit" }, { status: 404 });

    // True when the caller is here as the department that LENT this faculty (not as
    // the section's own department) - see lentNotReady below.
    let callerIsLender = false;
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!(await hodOwnsYear(db, session.collegeId, scope, ctx.section))) {
        callerIsLender = await isCrossDepartmentLender(db, session.collegeId, ownDepartmentNames(scope), sectionId, assignmentId);
        if (!callerIsLender) {
          return NextResponse.json({ error: "This section is not in your department." }, { status: 403 });
        }
      }
    } else if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
      const ok = await isTimetableIncharge(db, session.collegeId, session.uid, ctx.section.courseId, ctx.section.year);
      if (!ok) {
        const myNames = await inchargeOwnDepartmentNames(db, session.collegeId, session.uid);
        callerIsLender = await isCrossDepartmentLender(db, session.collegeId, myNames, sectionId, assignmentId);
        if (!callerIsLender) {
          return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
        }
      }
    }

    // The lab of an "add" or "lab" edit. Checked here, not inside compute() (which is pure and re-runnable): the lab
    // must exist, be active and be usable by the section's own department. Only the id is kept on the draft slot.
    let flexLabId: string | undefined;
    if (action === "lab") {
      const { cells, subjectId } = body;
      if (!subjectId || !Array.isArray(cells) || cells.length < 1 || cells.length > 80
        || cells.some((c) => typeof c?.day !== "string" || !Number.isInteger(c.period))) {
        return NextResponse.json({ error: "Pick a subject and at least one period." }, { status: 400 });
      }
    }
    if ((action === "add" || action === "lab") && body.labId) {
      if (typeof body.labId !== "string") return NextResponse.json({ error: "Select a lab from the list." }, { status: 400 });
      const lab = await resolveLabForSlot(db, session.collegeId, body.labId, ctx.section.department);
      if (!lab.ok) return NextResponse.json({ error: lab.error }, { status: lab.status });
      flexLabId = lab.value.labId;
    }

    // Pure over the draft it's handed, so it can be re-run against a fresher
    // copy if the transaction below retries.
    const compute = (draft: TimetableDraft): Outcome => {
      let slots: DraftSlot[];
      // Set only when canPlaceAcrossBreak actually let a lab block span a
      // break - surfaced to the client as a heads-up, not a warning (the
      // block still landed exactly where clicked/dragged).
      let adjustedNote: string | null = null;

      if (action === "merge" || action === "unmerge") {
        const day = body.fromDay;
        const from = Number(body.fromPeriod);
        const to = Number(body.toPeriod);
        if (!day || !Number.isInteger(from) || !Number.isInteger(to) || to <= from) {
          return { ok: false, status: 400, error: "fromDay, fromPeriod and a later toPeriod are required" };
        }
        const anchor = draft.slots.find((s) => s.assignmentId === assignmentId && s.day === day && s.periodNumber === from);
        if (!anchor) return { ok: false, status: 404, error: "That slot is not in the draft" };
        if (action === "merge") {
          for (let p = from; p <= to; p++) {
            if (!draft.slots.some((s) => s.day === day && s.periodNumber === p && s.subjectId === anchor.subjectId)) {
              return { ok: false, status: 400, error: "Only back-to-back periods of the same subject can be merged into one cell" };
            }
          }
        }
        // Every period from..to-1 on that day links to its next period - every
        // slot there, not just the anchor subject's: a split period (two
        // subjects taught in parallel) renders as one shared-width cell block
        // (continuousSpans groups by the period's whole occupant set), so if
        // only the anchor's own slot carried the flag, a reader that looks at
        // one subject at a time (a faculty's own Teaching Load - see
        // facultySpans) would see that subject as unmerged even though the
        // section timetable already draws it merged.
        slots = draft.slots.map((s) => {
          if (s.day !== day || s.periodNumber < from || s.periodNumber >= to) return s;
          if (action === "merge") return { ...s, mergeWithNext: true };
          const { mergeWithNext: _unlinked, ...rest } = s; // drop the key: Firestore rejects undefined
          void _unlinked;
          return rest;
        });
        return { ok: true, slots, adjustedNote: null };
      }

      if (action === "assign") {
        // Cell by cell, the subject's own slots in the picked cells are swapped for one slot per chosen faculty
        // (each with its batch / mid). Block structure (isBlockContinuation, mergeWithNext) is kept per cell.
        if (callerIsLender) return { ok: false, status: 403, error: "Only the section's own department can assign attendance faculty" };
        const cells = body.cells ?? [];
        const originals = draft.slots.filter((s) => s.subjectId === body.subjectId && cells.some((c) => c.day === s.day && c.period === s.periodNumber));
        const picked = (body.entries ?? []).map((e) => ({ e, a: ctx.assignments.find((x) => x.id === e.assignmentId && !x.isPast && x.subjectId === body.subjectId) }));
        if (picked.some((p) => !p.a)) return { ok: false, status: 404, error: "That teaching assignment is not on this section" };
        let work = draft.slots.filter((s) => !originals.includes(s));
        for (const c of cells) {
          const orig = originals.find((o) => o.day === c.day && o.periodNumber === c.period);
          if (!orig) return { ok: false, status: 400, error: "Every picked cell must hold this subject" };
          for (const { e, a } of picked) {
            const batch = e.labBatch?.trim() ?? "";
            const problem = validatePlacement(ctx, { slots: work }, {
              facultyId: a!.facultyId, facultyName: a!.facultyName, subjectId: a!.subjectId, day: c.day, startPeriod: c.period,
              blockSize: 1, ignore: new Set<string>(), coTeach: true, assignmentId: a!.id, labBatch: batch || undefined, midScope: e.midScope ?? null,
            });
            if (problem) return { ok: false, status: 409, error: problem };
            work = [...work, {
              ...(orig.displayCode ? { displayCode: orig.displayCode } : {}),
              ...(orig.mergeWithNext ? { mergeWithNext: true } : {}),
              ...(orig.labId ? { labId: orig.labId } : {}),
              ...(batch ? { labBatch: batch, batchPinned: true } : {}),
              ...(e.midScope != null ? { midScope: e.midScope } : {}),
              assignmentId: a!.id, facultyId: a!.facultyId, facultyName: a!.facultyName,
              subjectId: a!.subjectId, subjectName: a!.subjectName || orig.subjectName, subjectType: orig.subjectType,
              ...(orig.subjectCategory ? { subjectCategory: orig.subjectCategory } : {}),
              day: c.day as DayOfWeek, periodNumber: c.period, isBlockContinuation: Boolean(orig.isBlockContinuation),
            }];
          }
        }
        return { ok: true, slots: work, adjustedNote: null };
      }

      if (action === "lab") {
        // The picked cells' periods of ONE subject (every faculty of it) are held in `flexLabId`, or lose their lab.
        if (callerIsLender) return { ok: false, status: 403, error: "Only the section's own department can set the lab" };
        const cells = body.cells ?? [];
        const targets = draft.slots.filter((s) => s.subjectId === body.subjectId && cells.some((c) => c.day === s.day && c.period === s.periodNumber));
        if (targets.length === 0) return { ok: false, status: 404, error: "The picked periods do not hold this subject. Reload the timetable and try again." };
        slots = draft.slots.map((s) => {
          if (!targets.includes(s)) return s;
          if (flexLabId) return { ...s, labId: flexLabId };
          const { labId: _removed, ...rest } = s; // drop the key: Firestore rejects undefined
          void _removed;
          return rest;
        });
        return { ok: true, slots, adjustedNote: null };
      }

      if (action === "remove") {
        const { fromDay, fromPeriod } = body;
        if (!fromDay || !fromPeriod) {
          return { ok: false, status: 400, error: "fromDay and fromPeriod are required" };
        }
        const block = blockAt(draft, assignmentId, fromDay, Number(fromPeriod));
        if (block.length === 0) {
          return { ok: false, status: 404, error: "That slot is not in the draft" };
        }
        // Drop only this assignment's own slots, not every slot that happens to
        // share a cell (a split period has two assignments at the same
        // day+period) - `block` holds direct references into draft.slots, so
        // identity comparison scopes the removal correctly.
        slots = draft.slots.filter((s) => !block.includes(s));
      } else if (action === "add") {
        const { toDay, toPeriod } = body;
        if (!toDay || !toPeriod) {
          return { ok: false, status: 400, error: "toDay and toPeriod are required" };
        }

        const assignment = ctx.assignments.find((a) => a.id === assignmentId && !a.isPast);
        if (!assignment) {
          return { ok: false, status: 404, error: "That teaching assignment is not on this section" };
        }
        // An elective batch is one placement for every section its students sit in, with the tags attendance reads -
        // only the pinned placement (timetable-slots POST) can make it; a draft copy would reach this section alone.
        if ((assignment as { electiveGroupId?: string }).electiveGroupId && (assignment as { electiveBatch?: string }).electiveBatch) {
          return { ok: false, status: 409, error: "This page is out of date. Reload it and add the elective again." };
        }
        // A lent-in faculty can't be placed by the requesting side until the lending
        // department has shared their busy periods and closed the request. The
        // lender's own placing flow (callerIsLender) is not held back.
        const lendingDept = ctx.lentNotReady.get(assignmentId);
        const alreadyInDraft = draft.slots.some((s) => s.assignmentId === assignmentId);
        if (lendingDept && !callerIsLender && !alreadyInDraft) {
          return { ok: false, status: 409, error: `${lendingDept} hasn't finished this allocation yet - you can place ${assignment.facultyName || "this faculty"} once they notify you` };
        }
        const subject = ctx.subjectsById.get(assignment.subjectId);
        const subjectType = subject?.type ?? "THEORY";
        const override = subject ? ctx.rules.subjectBlockSizes?.[subjectBlockKey(subject)] : undefined;
        // No theory/lab default any more: a subject takes 1 period unless the
        // Principal set custom continuous slots for it in Settings.
        const blockSize = Math.max(1, body.blockSize ?? override ?? 1);

        const placeAt = Number(toPeriod);
        const placementOpts = {
          facultyId: assignment.facultyId,
          facultyName: assignment.facultyName,
          subjectId: assignment.subjectId,
          day: toDay,
          startPeriod: placeAt,
          blockSize,
          ignore: new Set<string>(),
          allowSplit: body.allowSplit,
          coTeach: body.coTeach,
          assignmentId,
          labBatch: flexLabBatch || undefined,
          midScope: body.midScope ?? null,
        };
        const problem = validatePlacement(ctx, draft, placementOpts);
        if (problem) {
          const acrossBreak = checkPlacementAcrossBreak(ctx, draft, placementOpts, problem);
          if (!acrossBreak.ok) {
            return { ok: false, status: 409, error: acrossBreak.problem };
          }
          adjustedNote = `This lab spans a break between periods ${placeAt} and ${placeAt + blockSize - 1} - placed as requested.`;
        }
        if (!body.confirmOverlap) {
          const overlapMsg = draftOverlapWarning(ctx, assignment.facultyId, assignment.facultyName, toDay, placeAt, blockSize);
          if (overlapMsg) {
            return { ok: false, status: 409, code: "FACULTY_OVERLAP", warning: true, error: overlapMsg };
          }
        }

        // Only one of the subject's own short codes may be chosen.
        const displayCode = body.displayCode?.trim().toUpperCase();
        if (displayCode) {
          const allowed = [subject?.shortCode, (subject as { altShortCode?: string } | undefined)?.altShortCode]
            .map((c) => c?.trim().toUpperCase());
          if (!allowed.includes(displayCode)) {
            return { ok: false, status: 400, error: "That short code isn't one of this subject's short codes" };
          }
        }

        const added: DraftSlot[] = Array.from({ length: blockSize }, (_, i) => ({
          ...(displayCode ? { displayCode } : {}),
          ...(flexLabBatch ? { labBatch: flexLabBatch, ...(body.batchPinned ? { batchPinned: true } : {}) } : {}),
          ...(body.midScope != null ? { midScope: body.midScope } : {}),
          ...(flexLabId ? { labId: flexLabId } : {}),
          assignmentId,
          facultyId: assignment.facultyId,
          facultyName: assignment.facultyName,
          subjectId: assignment.subjectId,
          subjectName: assignment.subjectName || subject?.name || "",
          subjectType,
          ...(subject?.category ? { subjectCategory: subject.category } : {}),
          day: toDay as DayOfWeek,
          periodNumber: placeAt + i,
          isBlockContinuation: i > 0,
        }));
        slots = [...draft.slots, ...added];
      } else {
        const { fromDay, fromPeriod, toDay, toPeriod } = body;
        if (!fromDay || !fromPeriod || !toDay || !toPeriod) {
          return { ok: false, status: 400, error: "fromDay, fromPeriod, toDay and toPeriod are required" };
        }
        const block = blockAt(draft, assignmentId, fromDay, Number(fromPeriod));
        if (block.length === 0) {
          return { ok: false, status: 404, error: "That slot is not in the draft" };
        }
        const moving = new Set(block.map((s) => cellKey(s.day, s.periodNumber)));

        const placeAt = Number(toPeriod);
        const placementOpts = {
          facultyId: block[0].facultyId,
          facultyName: block[0].facultyName,
          subjectId: block[0].subjectId,
          day: toDay,
          startPeriod: placeAt,
          blockSize: block.length,
          ignore: moving,
        };
        const problem = validatePlacement(ctx, draft, placementOpts);
        if (problem) {
          const acrossBreak = checkPlacementAcrossBreak(ctx, draft, placementOpts, problem);
          if (!acrossBreak.ok) {
            return { ok: false, status: 409, error: acrossBreak.problem };
          }
          adjustedNote = `This lab spans a break between periods ${placeAt} and ${placeAt + block.length - 1} - placed as requested.`;
        }
        if (!body.confirmOverlap) {
          const overlapMsg = draftOverlapWarning(ctx, block[0].facultyId, block[0].facultyName, toDay, placeAt, block.length);
          if (overlapMsg) {
            return { ok: false, status: 409, code: "FACULTY_OVERLAP", warning: true, error: overlapMsg };
          }
        }

        slots = draft.slots
          // Same identity-based scoping as the "remove" branch above - `moving`
          // (cellKey-based) stays for the occupancy check in validatePlacement,
          // but vacating the source cell must not also drop a split partner
          // (a different assignment) that shares the same day+period.
          .filter((s) => !block.includes(s))
          .concat(
            block.map((s, i) => ({
              ...s,
              day: toDay as DayOfWeek,
              periodNumber: placeAt + i,
              isBlockContinuation: i > 0,
            })),
          );
      }

      // Advisory only - see declaredBusyNote.
      if (!adjustedNote && action !== "remove") {
        const placed = slots.find((sl) => sl.assignmentId === assignmentId && sl.day === (body.toDay as string) && sl.periodNumber === Number(body.toPeriod));
        if (placed) {
          const size = slots.filter((sl) => sl.assignmentId === assignmentId && sl.day === placed.day && sl.periodNumber >= placed.periodNumber && sl.periodNumber < placed.periodNumber + 8).length;
          adjustedNote = declaredBusyNote(ctx, placed.facultyId, placed.facultyName, placed.day, placed.periodNumber, Math.max(1, size));
        }
      }
      return { ok: true, slots, adjustedNote };
    };

    // Read-modify-write of the whole `slots` array, and this draft is edited by
    // both the section's own HOD and a lending department at the same time -
    // without a transaction, whichever write lands last silently discards the
    // other's placements. The draft is re-read inside the transaction and every
    // constraint is re-validated against that fresh copy.
    const ref = draftRef(db, session.collegeId, sectionId, ctx.currentSemester);
    const outcome = await db.runTransaction(async (tx): Promise<Outcome> => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { ok: false, status: 404, error: "No draft to edit" };
      const result = compute({ id: snap.id, ...snap.data() } as TimetableDraft);
      if (!result.ok) return result;
      // Any hand edit returns the timetable to draft state until republished.
      tx.set(ref, { slots: sortSlots(result.slots), status: "DRAFT", facultyIds: draftFacultyIds(result.slots) }, { merge: true });
      return result;
    });
    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.error, ...(outcome.code ? { code: outcome.code } : {}), ...(outcome.warning ? { warning: true } : {}) },
        { status: outcome.status },
      );
    }
    const { slots, adjustedNote } = outcome;

    return NextResponse.json({ slots: sortSlots(slots), adjustedNote });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/timetable/draft PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF");
    const { searchParams } = new URL(request.url);
    const sectionId = searchParams.get("sectionId");
    if (!sectionId) return NextResponse.json({ error: "Select a section." }, { status: 400 });
    // Optional - the Timetable editor's own semester picker. Omitted keeps
    // the previous "whatever today's date resolves to" default.
    const semesterParam = searchParams.get("semester");
    const requestedSemester = semesterParam != null ? Number(semesterParam) : null;

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const sectionSnap = await collegeRef.collection("sections").doc(sectionId).get();
    if (!sectionSnap.exists) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    const section = sectionSnap.data() as { courseId: string; year: number };
    const semesterResult = await resolveRequestedSemester(db, session.collegeId, section.courseId, section.year, requestedSemester, undefined, { forWrite: true });
    if (!semesterResult.ok) {
      return NextResponse.json({ error: semesterResult.error }, { status: 400 });
    }
    const ref = draftRef(db, session.collegeId, sectionId, semesterResult.semester);

    // An HOD could otherwise wipe another department's in-progress,
    // unpublished timetable outright - checked against the draft's own
    // stored `department` (set at creation, see POST above), no extra
    // Section read needed. Nothing to protect if no draft exists yet.
    if (session.role === "HOD") {
      const snap = await ref.get();
      if (snap.exists) {
        const department = (snap.data() as { department?: string }).department;
        const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
        if (!department || !(await hodOwnsYear(db, session.collegeId, scope, { department, year: section.year, courseId: section.courseId }))) {
          return NextResponse.json({ error: "This section is not in your department." }, { status: 403 });
        }
      }
    } else if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
      const ok = await isTimetableIncharge(db, session.collegeId, session.uid, section.courseId, section.year);
      if (!ok) {
        return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
      }
    }

    // Discards the draft only. Published slots in `timetableSlots` are untouched,
    // so this can never remove a live timetable.
    await ref.delete();

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/timetable/draft DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
