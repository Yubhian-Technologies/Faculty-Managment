export const dynamic = "force-dynamic";

import { usableDocIds } from "@/lib/firestore/reservedIds";
import { loadCatalogSubjects, subjectsWithSerials, type SubjectDoc } from "@/lib/timetable/catalogSubjects";
import { stampTimetableAdminUpdate } from "@/lib/timetable/adminStamp";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { loadSectionSlots } from "@/lib/students/sectionWeekStore";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { pinSlotWithChecks, pinSlotsBatchWithChecks } from "@/lib/timetable/pinSlot";
import { openLendDepartment } from "@/lib/teaching/requestAllocations";
import { resolveLabForSlot } from "@/lib/labs/labService";
import { loadTimingLookup } from "@/lib/timetable/facultyOverlap";
import { makeLiveSlotPredicate } from "@/lib/timetable/liveSlots";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { hodOwnsYear } from "@/lib/departments/hodYear";
import { getActiveSubstitutionsForDates, currentWeekDateKeys } from "@/lib/leave/periodCoverage";
import { resolveSectionCurrentSemester, resolveRequestedSemester, matchesCurrentSemester } from "@/lib/college/semester";
import { matchesCurrentAcademicYear } from "@/lib/college/academicSession";
import { isTimetableIncharge } from "@/lib/departments/timetableIncharge";
import { chunkValues, getInChunks } from "@/lib/firestore/inQuery";
import { FieldPath } from "firebase-admin/firestore";
import type { DayOfWeek, SubjectType, TimetableRules, TimetableSlot } from "@/types";
import { DEFAULT_TIMETABLE_RULES } from "@/types";
import { loadDepartmentIndex, stampDepartmentIds } from "@/lib/departments/stampIds";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { electiveAssignments, inAcademicYear } from "@/lib/openElectives/batchRoster";

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF", "VICE_PRINCIPAL", "EXAM_CELL", "ACADEMICS");
    const { searchParams } = new URL(request.url);
    const sectionId = searchParams.get("sectionId");
    if (!sectionId) {
      return NextResponse.json({ error: "Select a section." }, { status: 400 });
    }
    // Optional - the Timetable editor's own semester picker, or Timetable
    // History browsing a semester other than whichever is live today.
    // Omitted keeps the previous "whatever today's date resolves to" default.
    const semesterParam = searchParams.get("semester");
    const requestedSemester = semesterParam != null ? Number(semesterParam) : null;
    // Optional - Timetable History browsing a PAST cohort's own timetable for
    // this same section (a Section is a fixed year-slot a new cohort occupies
    // every academic year - see Section.batch). Omitted keeps the previous
    // "this session" default.
    const academicYearParam = searchParams.get("academicYear");
    // Optional - the grid's own calendar picker, browsing a week other than
    // the current one. Any date within the target week works (see
    // currentWeekDateKeys, which resolves it back to that week's Monday).
    // Omitted keeps the previous "this calendar week" default.
    const weekParam = searchParams.get("week");

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const sectionSnap = await collegeRef.collection("sections").doc(sectionId).get();
    if (!sectionSnap.exists) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    const section = sectionSnap.data() as { courseId: string; year: number };
    // A master subject is filed under whichever department's Course doc created it, but is meant
    // to be shared by every sibling department on the same Course Catalog entry (see
    // SubjectMasterService's own doc-comment) - resolve those siblings' courseIds too, so a subject
    // created under a DIFFERENT department's course doc still resolves its shortCode/type correctly
    // here, the same way /api/college/subjects?catalogId= already does.
    const [semesterResult, ownCourseSnap] = await Promise.all([
      resolveRequestedSemester(db, session.collegeId, section.courseId, section.year, requestedSemester),
      collegeRef.collection("courses").doc(section.courseId).get(),
    ]);
    if (!semesterResult.ok) {
      return NextResponse.json({ error: semesterResult.error }, { status: 400 });
    }
    const ownCatalogId = (ownCourseSnap.data() as { catalogId?: string } | undefined)?.catalogId;
    const subjectCourseIds = ownCatalogId
      ? (await collegeRef.collection("courses").where("catalogId", "==", ownCatalogId).get()).docs.map((d) => d.id)
      : [section.courseId];
    // Filter by `matchSemester`: once every semester of the course-year has ended it matches only untagged slots, not all of them.
    const currentSemester = semesterResult.matchSemester ?? semesterResult.semester;
    const currentAcademicYear = await resolveCollegeAcademicYear(db, session.collegeId);
    const requestedAcademicYear = academicYearParam || currentAcademicYear;
    // Explicitly browsing an OLDER session (Timetable History) needs strict
    // equality, not the usual null-tolerant match - an untagged/legacy slot
    // is far more likely to just be today's current data than genuinely from
    // whatever specific past year was asked for, so it should show up under
    // "current" (the default, still lenient) but never get mislabeled as a
    // specific history year it may not actually belong to.
    const isBrowsingPastYear = requestedAcademicYear !== currentAcademicYear;

    const [sectionSlots, assignmentsSnap, catalog, rulesSnap] = await Promise.all([
      // `week` is sent only by screens that show a week, so those take the section's stored copy (2 reads, not one per
      // period). Without it the caller is an editor, which must see its own save at once: read the slots themselves.
      weekParam
        ? loadSectionSlots(db, session.collegeId, sectionId)
        : collegeRef.collection("timetableSlots").where("sectionId", "==", sectionId).get()
          .then((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }) as TimetableSlot & { id: string })),
      // Only for the HOD's per-subject cell colour (on-screen display).
      collegeRef.collection("teachingAssignments").where("sectionId", "==", sectionId).select("cellColor").get(),
      // Joined onto each slot below so the Timetable pages' Theory/Practical
      // filter can group by SubjectType without a second round-trip - same
      // technique as student/me/timetable/route.ts's own Theory/Lab filter.
      // Master subjects are scoped by courseId + regulation (no year), so we
      // query by courseId without a year filter - across every sibling
      // department's courseId on the same catalog (subjectCourseIds above),
      // not just this section's own. Legacy subjects (which have year) are
      // also matched since they share one of these same courseIds.
      // The same for every user of the college and rarely changed, so it is kept for 5 minutes and shared by every server
      // instance (lib/timetable/catalogSubjects.ts): about 530 subjects and 1,200 curriculum rows for a catalog entry, which
      // used to be read again on every call. The subject and curriculum writers expire it.
      loadCatalogSubjects(db, session.collegeId, subjectCourseIds),
      // The college's own working days, so a read-only grid lays out over the
      // days this college actually teaches instead of a hardcoded Mon-Sat.
      collegeRef.collection("settings").doc("timetableRules").get(),
    ]);
    const rules: TimetableRules = rulesSnap.exists
      ? { ...DEFAULT_TIMETABLE_RULES, ...(rulesSnap.data() as Partial<TimetableRules>) }
      : DEFAULT_TIMETABLE_RULES;

    const subjectsById = new Map<string, SubjectDoc>(catalog.subjects.map((d) => [d.id, d]));

    // A prior semester's or prior session's published slots stay in
    // Firestore as history (see publish/route.ts) but drop out of this
    // "current timetable" read once the next one starts - unless `semester`/
    // `academicYear` above explicitly asked for that prior one.
    const filteredSlots = sectionSlots
      .filter((s) =>
        matchesCurrentSemester(s.semester, currentSemester) &&
        (isBrowsingPastYear ? s.academicYear === requestedAcademicYear : matchesCurrentAcademicYear(s.academicYear, requestedAcademicYear))
      );

    // Cross-department feeder subjects (e.g. Basic Science subjects for 1st Year engineering branches)
    // belong to a feeder Course doc, not section.courseId. Backfill any missing subject IDs so
    // slotShortCode and subjectType can be resolved accurately on the client.
    const missingSubjectIds = Array.from(
      new Set(usableDocIds(filteredSlots.map((s) => s.subjectId)).filter((id) => !subjectsById.has(id)))
    );
    const extraSubjects: SubjectDoc[] = [];
    if (missingSubjectIds.length > 0) {
      const extraSnaps = await Promise.all(
        chunkValues(missingSubjectIds).map((ids) => collegeRef.collection("subjects").where(FieldPath.documentId(), "in", ids).get())
      );
      for (const extraSnap of extraSnaps) {
        for (const d of extraSnap.docs) {
          const doc = { id: d.id, ...(d.data() as object) };
          subjectsById.set(d.id, doc);
          extraSubjects.push(doc);
        }
      }
    }

    const colorByAssignment = new Map(assignmentsSnap.docs.map((d) => [d.id, (d.data() as { cellColor?: string }).cellColor]));
    const rawSlots = filteredSlots.map((s) => ({
      ...s,
      cellColor: colorByAssignment.get(s.assignmentId),
      subjectType: s.subjectId ? (subjectsById.get(s.subjectId) as { type?: SubjectType } | undefined)?.type : undefined
    }));

    // Overlay the displayed week's approved-leave substitutions, if any -
    // who's actually taking a period on a given day instead of the regular
    // weekly assignment (see lib/leave/periodCoverage.ts). Covers every day
    // of that week, not just today - see currentWeekDateKeys. Only ever the
    // week actually being viewed (weekParam, defaulting to this week) - a
    // substitution dated for a different week simply isn't in this set, so
    // it never shows up under the wrong day. Never changes the underlying
    // record, just what this read returns.
    const substitutions = await getActiveSubstitutionsForDates(db, session.collegeId, currentWeekDateKeys(weekParam ?? undefined));
    const substitutionBySlotId = new Map(substitutions.map((s) => [s.timetableSlotId, s]));
    const slots = rawSlots.map((s) => {
      const sub = substitutionBySlotId.get((s as { id: string }).id);
      return sub
        ? { ...s, substituteFacultyId: sub.substituteFacultyId, substituteFacultyName: sub.substituteFacultyName, substituteForName: sub.requesterName, substituteDate: sub.date }
        : s;
    });

    const sectionDepartment = (section as { department?: string }).department;
    // The catalog's subjects, then the extra ones a slot names (filed under another course), each with its curriculum position.
    return NextResponse.json({ slots, subjects: await subjectsWithSerials(db, session.collegeId, catalog, extraSubjects, sectionDepartment), workingDays: rules.workingDays });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/timetable-slots GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    // VICE_PRINCIPAL included to match the sibling draft/publish routes
    // (timetable/draft/route.ts, timetable/publish/route.ts), which already
    // grant this role the same capability - manually pinning one slot is a
    // narrower version of the same "build this section's timetable" action
    // those routes allow.
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF");
    const body = (await readJsonBody(request)) as {
      assignmentId: string;
      day: DayOfWeek;
      periodNumber: number;
      classroom?: string;
      // Explicit opt-in for a split period (two+ subjects/faculty sharing
      // one section+day+period, e.g. half the section in an English Lab and
      // half in a Chemistry Lab at once) - only set by a deliberate "add
      // another subject to this period" action, never inferred, so an
      // ordinary double-booking still gets rejected below by default.
      allowSplit?: boolean;
      // Free-text lab sub-group label - see TimetableSlot.labBatch's own
      // doc-comment. Set only at creation time from the row's "Lab Batch"
      // field in TeachingAssignmentsEditor.
      labBatch?: string;
      // The lab this period is held in (colleges/{id}/labs/{labId}); see TimetableSlot.labId. `classroom` is then
      // set from the lab's name, so a typed room and a lab are never both stored.
      labId?: string;
      confirmOverlap?: boolean;
    };

    const { assignmentId, day, periodNumber } = body;
    if (!assignmentId || !day || !periodNumber) {
      return NextResponse.json({ error: "assignmentId, day and periodNumber are required" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const assignmentSnap = await collegeRef.collection("teachingAssignments").doc(assignmentId).get();
    if (!assignmentSnap.exists) return NextResponse.json({ error: "Teaching assignment not found. It may have been deleted." }, { status: 404 });
    const assignmentData = assignmentSnap.data() as {
      facultyId: string; facultyName: string; courseId?: string; year?: number;
      sectionId?: string; subjectId: string; subjectName: string; department: string;
      timetableSemester?: number;
    };

    if (!assignmentData.sectionId || !assignmentData.courseId || assignmentData.year == null) {
      return NextResponse.json(
        { error: "Teaching assignment must be linked to a course, year, and section to schedule timetable slots" },
        { status: 400 }
      );
    }
    const assignment = {
      ...assignmentData,
      courseId: assignmentData.courseId,
      year: assignmentData.year,
      sectionId: assignmentData.sectionId,
    };

    // This pins a slot straight into a section's published timetable - an
    // HOD may only do that for their own department (or one they own/manage),
    // same restriction as publish/route.ts and timetable/draft above. Was
    // previously unchecked - any HOD who knew/guessed another department's
    // assignmentId could pin a slot into that department's section.
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!(await hodOwnsYear(db, session.collegeId, scope, assignment))) {
        return NextResponse.json({ error: "That teaching assignment is not in your department" }, { status: 403 });
      }
    } else if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
      const ok = await isTimetableIncharge(db, session.collegeId, session.uid, assignment.courseId, assignment.year);
      if (!ok) {
        return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
      }
    }

    // The lab, when one was picked: it must exist, be active and be usable by the department scheduling the period.
    let lab: { labId: string; classroom: string } | null = null;
    if (body.labId) {
      if (typeof body.labId !== "string") return NextResponse.json({ error: "Select a lab from the list." }, { status: 400 });
      const resolved = await resolveLabForSlot(db, session.collegeId, body.labId, assignment.department);
      if (!resolved.ok) return NextResponse.json({ error: resolved.error }, { status: resolved.status });
      lab = resolved.value;
    }

    // A faculty lent in through an Assignment Request can't be placed until the lending
    // department has shared their busy periods and closed the request.
    const lendingDept = await openLendDepartment(db, session.collegeId, assignment.sectionId, assignmentId);
    if (lendingDept) {
      return NextResponse.json({ error: `${lendingDept} hasn't finished this allocation yet - you can place ${assignment.facultyName || "this faculty"} once they notify you` }, { status: 409 });
    }

    // This assignment's own course-year semester - stamped onto the new slot
    // below, and used to exclude a PRIOR semester's own slots (history, not
    // a live conflict) from both checks that follow. Prefers the semester
    // the assignment itself was created under (see teaching-assignments/
    // route.ts POST) so a slot pinned outside that semester's own live date
    // window still lands under the right one, rather than re-resolving
    // "today" and possibly landing under a DIFFERENT semester than the
    // assignment it's for.
    const assignmentSemester = assignment.timetableSemester
      ?? await resolveSectionCurrentSemester(db, session.collegeId, assignment.courseId, assignment.year);
    // This session - same reasoning as teaching-assignments/route.ts POST.
    const currentAcademicYear = await resolveCollegeAcademicYear(db, session.collegeId);

    // This route backs the manual per-faculty pin (see `source: "MANUAL"`
    // below) and previously skipped the college's own TimetableRules
    // entirely - a human deliberately placing one period is still bound by
    // the same working-days and daily-cap rules the draft editor enforces,
    // not just the section/faculty double-booking checks further down.
    const rulesSnap = await collegeRef.collection("settings").doc("timetableRules").get();
    const rules: TimetableRules = rulesSnap.exists
      ? { ...DEFAULT_TIMETABLE_RULES, ...(rulesSnap.data() as Partial<TimetableRules>) }
      : DEFAULT_TIMETABLE_RULES;

    if (!rules.workingDays.includes(day)) {
      return NextResponse.json({ error: `${day} is not a working day.` }, { status: 400 });
    }

    // The daily cap, the cell-taken / split-lab rules and the write are ONE transaction under the section's
    // and the faculty member's guard documents (lib/timetable/pinSlot.ts), so
    // two pins landing together can't both pass the checks.
    const deptIndex = await loadDepartmentIndex(db, session.collegeId);
    // An elective batch (students of several sections, one faculty) is placed in EVERY section its students sit in, in
    // one go - and a batch shares its cell with the other batches of the subject (split period).
    const elective = (assignmentData as { electiveGroupId?: string; electiveBatch?: string });
    const tag = elective.electiveGroupId && elective.electiveBatch ? { electiveGroupId: elective.electiveGroupId, electiveBatch: elective.electiveBatch } : null;
    // Same subject, batch, semester and year only: another subject of the group may use the same batch name.
    const ofGroup = tag ? await electiveAssignments(db, session.collegeId, tag.electiveGroupId) : [];
    const own = ofGroup.find((a) => a.id === assignmentId);
    const siblingIdSet = new Set(ofGroup.filter((a) => !!own && a.id !== own.id && !!a.sectionId && a.batch === own.batch && a.subjectId === own.subjectId
      && a.semester === own.semester && (!own.academicYear || inAcademicYear(a, own.academicYear))).map((a) => a.id));
    const siblingAssignments = siblingIdSet.size
      ? (await db.getAll(...[...siblingIdSet].map((id) => collegeRef.collection("teachingAssignments").doc(id)))).filter((d) => d.exists)
      : [];
    const { lookup: timingLookup } = await loadTimingLookup(db, session.collegeId, [
      { courseId: assignment.courseId, year: assignment.year },
      ...siblingAssignments.map((d) => ({ courseId: String(d.get("courseId")), year: Number(d.get("year")) })),
    ]);
    const buildPinInput = (a: { id: string; facultyId: string; facultyName: string; courseId: string; year: number; sectionId: string; subjectId: string; subjectName: string; department: string }) => ({
      db,
      collegeId: session.collegeId,
      assignmentId: a.id,
      facultyId: a.facultyId,
      facultyName: a.facultyName,
      courseId: a.courseId,
      year: a.year,
      sectionId: a.sectionId,
      subjectId: a.subjectId,
      subjectName: a.subjectName,
      department: a.department,
      day,
      periodNumber: Number(periodNumber),
      classroom: lab ? lab.classroom : (body.classroom ?? null),
      ...(lab ? { labId: lab.labId } : {}),
      labBatch: body.labBatch,
      allowSplit: tag ? true : body.allowSplit,
      semester: assignmentSemester,
      currentAcademicYear,
      isLiveSlot: makeLiveSlotPredicate(timingLookup, currentAcademicYear),
      timingLookup,
      confirmOverlap: body.confirmOverlap === true,
      stamp: (data: Record<string, unknown>) => (tag ? { ...stampDepartmentIds(data, deptIndex), ...tag } : stampDepartmentIds(data, deptIndex)),
      writer: session.uid,
    });

    if (siblingAssignments.length === 0) {
      const pinned = await pinSlotWithChecks(buildPinInput({ id: assignmentId, ...assignment }));
      if (!pinned.ok) {
        return NextResponse.json(
          { error: pinned.error, ...(pinned.code ? { code: pinned.code } : {}), ...(pinned.warning ? { warning: true } : {}) },
          { status: 409 },
        );
      }
      await stampTimetableAdminUpdate(db, session.collegeId, assignment.sectionId, session);
      return NextResponse.json({ id: pinned.id }, { status: 201 });
    }

    const batchItems = [
      buildPinInput({ id: assignmentId, ...assignment }),
      ...siblingAssignments.map((sib) => {
        const a = sib.data() as { facultyId: string; facultyName: string; courseId: string; year: number; sectionId: string; subjectId: string; subjectName: string; department: string };
        return buildPinInput({ id: sib.id, ...a });
      }),
    ];
    const batchOutcome = await pinSlotsBatchWithChecks(batchItems);
    if (!batchOutcome.ok) {
      return NextResponse.json(
        { error: batchOutcome.error, ...(batchOutcome.code ? { code: batchOutcome.code } : {}), ...(batchOutcome.warning ? { warning: true } : {}) },
        { status: 409 },
      );
    }
    await Promise.all(
      Array.from(new Set(batchItems.map((i) => i.sectionId))).map((sId) =>
        stampTimetableAdminUpdate(db, session.collegeId, sId, session),
      ),
    );
    return NextResponse.json({ id: batchOutcome.ids[0], ids: batchOutcome.ids }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/timetable-slots POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
