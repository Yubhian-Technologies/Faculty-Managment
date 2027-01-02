export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { cascadeDeleteSection, findSectionHistory, sectionHistoryMessage } from "@/lib/sections/sectionDeletion";
import { syncGatePasses } from "@/lib/gatePasses/keepCurrent";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope, canHodEditDepartment, canHodEditDepartmentId } from "@/lib/departments/scope";
import { canHodExclusivelyOwnDepartmentYear, type DepartmentYearRow } from "@/lib/departments/managedBranches";
import { notConfiguredMessage } from "@/lib/college/taughtYears";
import { resolveLoginUidForFacultyMember } from "@/lib/faculty/resolveFacultyMemberId";
import { resolveDepartmentCourseScope, regulationsForCourseYearByBatch, regulationsForBatchStartYear } from "@/lib/college/academicStructure";
import { parseBatchStartYear, deriveBatch, parseAcademicYearStart, currentAcademicStartYear } from "@/lib/college/academicSession";
import { isNameOrChildAmong } from "@/lib/departments/codeOrNameResolver";
import type { DepartmentCourseScope } from "@/types";
import { loadDepartmentIndex, stampDepartmentIds } from "@/lib/departments/stampIds";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import {
  applySectionRenames, resumeSectionRename, startSectionRename, totalRecords,
  SectionRenamePendingError, type PendingRename, type RenamePlan, type SectionRenameCounts,
} from "@/lib/sections/sectionRename";
import { SectionKeyTakenError } from "@/lib/sections/sectionKeys";
import {
  curriculumWarnings, dimsOf, isSectionMove, previewSectionMove, runSectionMove, startSectionMove, MOVE_SECTION_FIELDS,
  type MoveResult, type PendingMove,
} from "@/lib/sections/sectionRelocate";
import { syncGatePassesOfStudents } from "@/lib/gatePasses/keepCurrent";
import { requirePasswordConfirm } from "@/lib/auth/passwordConfirm";

// Carries a rename to every record (lib/sections/sectionRename.ts), trying once more in the same request when a step
// fails. null = it still did not finish: the section keeps `pendingRename` and Retry finishes it.
async function finishRename(db: FirebaseFirestore.Firestore, collegeId: string, plan: RenamePlan, actor: { uid: string; name: string }): Promise<SectionRenameCounts | null> {
  try {
    return await applySectionRenames(db, collegeId, [plan], actor);
  } catch (first) {
    console.error("[sections/[id] PATCH] rename, trying again", first);
    try {
      return (await resumeSectionRename(db, collegeId, plan.section.id))?.counts ?? null;
    } catch (second) {
      console.error("[sections/[id] PATCH] rename not finished", second);
      return null;
    }
  }
}

// Moves the records (lib/sections/sectionRelocate.ts), trying once more in the same request. null = still not done:
// the section keeps `pendingMove` and Retry finishes it.
async function finishMove(db: FirebaseFirestore.Firestore, collegeId: string, sectionId: string) {
  for (const attempt of [1, 2]) {
    try {
      return await runSectionMove(db, collegeId, sectionId, await loadDepartmentIndex(db, collegeId));
    } catch (err) {
      console.error(`[sections/[id] PATCH] move, attempt ${attempt}`, err);
    }
  }
  return null;
}

const moveNotFinished = (to: { department: string; year: number; secondaryDepartment: string }) => NextResponse.json(
  {
    error: "Unable to finish moving the section. Nothing has been lost; choose Retry to finish it.",
    code: "MOVE_NOT_FINISHED",
    pendingMove: { to },
  },
  { status: 500 },
);

// Today's gate passes, and the trail, once a move is done.
async function afterMove(db: FirebaseFirestore.Firestore, collegeId: string, sectionId: string, actor: { uid: string; name: string }, move: PendingMove, result: MoveResult) {
  await syncGatePassesOfStudents(db, collegeId, result.studentIds);
  await writeAuditLogSafe(db, collegeId, {
    action: "SECTION_MOVED", performedBy: actor.uid, performedByName: actor.name, targetId: sectionId,
    details: { moveId: move.moveId, from: move.from, to: move.to, students: result.students, records: result.records, legacyAssignmentsAmbiguous: result.legacyAssignmentsAmbiguous },
  });
}

const movedSummary = (result: MoveResult) => ({ students: result.students, records: Object.values(result.records).reduce((a, b) => a + b, 0) });

const pendingMessage = (to: string) => `A rename of this section to ${to} is not finished. Choose Retry to finish it first.`;

// A parent department's HOD has full (not just view-only) access to their own
// sub-departments' sections, and a sub-HOD has the same over every branch
// grouped/managed under them (e.g. a Basic Science sub-HOD who runs CSE's
// first-year sections) - same edit/delete rights as on their own department.
// canHodEditDepartment centralizes that rule (own + child + managed); only a
// section reached solely via `secondaryDepartments` cross-listing stays
// view-only. Firestore security rules aren't in play here (admin SDK), so this
// is the only enforcement point.
//
// A managed branch is only actually owned by the managing (sub-)HOD for the
// YEARS that relationship covers (e.g. CIVIL under BS-English, for the shared
// first year only) - Year 2 onward stays with CIVIL's own dedicated HOD, even
// though the department name matches. canHodEditDepartment alone can't tell
// the two apart since it only looks at the name, so resolveBranchYearOwner
// disambiguates using the section's year - mirrors sections GET's own check.
async function assertHodOwnsSection(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  scope: Awaited<ReturnType<typeof getHodDepartmentScope>>,
  sectionDepartment: string,
  sectionYear: number,
  sectionCourseId: string | undefined
): Promise<boolean> {
  // Cheap gate first, so a department plainly outside this HOD's tree costs no
  // Firestore reads. The real decision is the year-aware one below.
  if (!canHodEditDepartment(scope, sectionDepartment)) return false;
  const [deptsSnap, courseSnap] = await Promise.all([
    db.collection("colleges").doc(collegeId).collection("departments").get(),
    sectionCourseId ? db.collection("colleges").doc(collegeId).collection("courses").doc(sectionCourseId).get() : Promise.resolve(null),
  ]);
  const departments = deptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as DepartmentYearRow[];
  // A manager can run more than one course with different years, so ownership
  // must resolve against THIS section's own course, not just its department.
  const catalogId = courseSnap?.exists ? (courseSnap.data() as { catalogId?: string } | undefined)?.catalogId : undefined;
  // Sections deliberately uses the STRICTER sibling here, not the shared
  // `canHodEditDepartmentYear` Teaching Assignments/Students rely on: a branch
  // that is simultaneously a true child of one department AND grouped under a
  // different department's `managedDepartments` for the shared first year
  // (e.g. "data science" is Artificial Intelligence's own child but Year 1
  // runs under "BASIC SCIENCE ENGLISH") must be edited/deleted ONLY by the
  // shared-year manager for that year - the branch's own permanent HOD gets
  // view-only there (see college/sections GET's matching accessLevel tag),
  // full ownership resuming once their own dedicated years start. See
  // canHodExclusivelyOwnDepartmentYear's own doc-comment for why this can't
  // just be the shared function.
  return canHodExclusivelyOwnDepartmentYear(scope, departments, sectionDepartment, sectionYear, catalogId);
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // HOD-managed (own dept + sub-departments + managed branches); Super Admin
    // override. Ownership within the HOD's tree is enforced further below.
    const session = await requireCollegeMember("HOD", "SUPER_ADMIN");
    const { id } = await params;
    const body = (await readJsonBody(request)) as {
      courseId?: string;
      name?: string;
      year?: number;
      batch?: string;
      studentCount?: number;
      facultyInchargeUid?: string | null;
      facultyInchargeName?: string;
      departmentId?: string;
      secondaryDepartment?: string | null;
      regulation?: string | null;
      classroomNumber?: string | null;
      /** Count what a move would change, writing nothing. */
      dryRun?: boolean;
      /** Finish a move that stopped. */
      retryMove?: boolean;
    };

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("sections").doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });

    const oldSection = snap.data() as { department?: string; name?: string; year?: number; courseId?: string; batch?: string; pendingRename?: PendingRename };
    const sectionDept = oldSection.department ?? "";
    const sectionYear = oldSection.year ?? 0;

    // Computed once and reused below for the reassignment check - avoids a
    // second getHodDepartmentScope round-trip for HOD callers moving a section.
    let hodScope: Awaited<ReturnType<typeof getHodDepartmentScope>> | null = null;
    if (session.role === "HOD") {
      hodScope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!(await assertHodOwnsSection(db, session.collegeId, hodScope, sectionDept, sectionYear, oldSection.courseId))) {
        return NextResponse.json({ error: "You can only edit sections in your own department" }, { status: 403 });
      }
    }

    const stopped = (snap.data() as { pendingMove?: PendingMove }).pendingMove;
    if (body.retryMove) {
      if (!stopped) return NextResponse.json({ error: "This section has no unfinished move." }, { status: 409 });
      const done = await finishMove(db, session.collegeId, id);
      if (!done) return moveNotFinished(stopped.to);
      const actor = { uid: session.uid, name: session.email || session.role };
      await afterMove(db, session.collegeId, id, actor, done.move, done.result);
      if (done.move.renameTo) {
        const plan = await startSectionRename(db, session.collegeId, id, done.move.renameTo, actor);
        if (plan && !(await finishRename(db, session.collegeId, plan, actor))) {
          return NextResponse.json(
            { error: `The section was moved. Unable to finish renaming it to ${plan.to}; choose Retry to finish it.`, code: "RENAME_NOT_FINISHED", pendingRename: { from: plan.from, to: plan.to } },
            { status: 500 },
          );
        }
      }
      return NextResponse.json({ success: true, moved: movedSummary(done.result) });
    }

    // A section's year is fixed once it's created - moving its enrolled
    // cohort to the next year is a promotion, not a field edit. Without this,
    // an HOD could bump e.g. a Basic Science Year-1 section straight to
    // "Year 2" in place, even though Basic Science (a shared first-year
    // department) was never assigned to teach Year 2 at all - its real
    // Year-2 cohort belongs in each branch's own dedicated section instead.
    // Super Admin keeps the override, for support-driven data correction.
    if (session.role === "HOD" && body.year != null && Number(body.year) !== sectionYear) {
      return NextResponse.json(
        { error: "A section's year can't be changed after it's created." },
        { status: 400 }
      );
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };

    const courseId = body.courseId ?? (snap.data() as { courseId?: string }).courseId;
    const targetYear = body.year != null ? Number(body.year) : (snap.data() as { year?: number }).year;

    let course: { name: string; durationYears: number; departmentId?: string; catalogId?: string } | null = null;
    if (courseId && (body.courseId != null || body.year != null || body.departmentId != null)) {
      const courseSnap = await db.collection("colleges").doc(session.collegeId).collection("courses").doc(courseId).get();
      if (!courseSnap.exists) return NextResponse.json({ error: "Course not found. It may have been deleted." }, { status: 404 });
      course = courseSnap.data() as { name: string; durationYears: number; departmentId?: string; catalogId?: string };
      if (targetYear != null && (targetYear < 1 || targetYear > course.durationYears)) {
        return NextResponse.json({ error: `Year must be between 1 and ${course.durationYears} for ${course.name}` }, { status: 400 });
      }
      // Also must be a year this section's OWNING department is actually
      // assigned to teach for this specific course (Department.courseScopes,
      // resolved per the course's catalogId) - narrower than the course's raw
      // duration whenever a per-course override applies, e.g. switching a
      // section from a department's Bachelor of Technology (years 2-4) to its
      // independent Master of Technology (years 1-2 only) while the section's
      // fixed year is 3. Only checked against the section's own department -
      // the departmentId-reassignment block below validates the target
      // department separately when that's also changing.
      //
      // Only re-run this when the section's year or course is actually
      // changing. An unchanged (year, course) pair on an existing section was
      // already validated at creation - re-checking it on every unrelated edit
      // (faculty incharge, name, regulation, batch) would retroactively lock a
      // section whose department's scope was later narrowed (e.g. a Year-1
      // managed-branch section once its manager grouping was removed, or a flat
      // assignedYears frozen into a tighter per-course courseScopes), with no
      // UI path for a branch HOD to widen their own courseScopes. The
      // course-switch case (this guard's real purpose, above) still sets
      // body.courseId; an HOD year change is already rejected further up.
      const courseChanging = body.courseId != null && body.courseId !== oldSection.courseId;
      const yearChanging = body.year != null && Number(body.year) !== sectionYear;
      if (targetYear != null && sectionDept && (courseChanging || yearChanging)) {
        const deptSnap = await db.collection("colleges").doc(session.collegeId)
          .collection("departments").where("name", "==", sectionDept).limit(1).get();
        if (!deptSnap.empty) {
          const deptDoc = deptSnap.docs[0].data() as
            { assignedYears?: number[]; secondaryDepartments?: string[]; courseScopes?: Record<string, DepartmentCourseScope>; parentDepartmentId?: string };
          let allowedYears = resolveDepartmentCourseScope(deptDoc, course.catalogId).assignedYears;
          // A sub-department created by an HOD carries no assignedYears/
          // courseScopes of its own (Principal-only override, stripped from
          // anything HOD-created) - it inherits its parent's instead, same
          // fallback managerEffectiveYears (hodScope.ts) already uses for
          // Sections/Teaching Assignments/Timetable.
          if (allowedYears.length === 0 && deptDoc.parentDepartmentId) {
            const parentSnap = await db.collection("colleges").doc(session.collegeId)
              .collection("departments").doc(deptDoc.parentDepartmentId).get();
            if (parentSnap.exists) {
              allowedYears = resolveDepartmentCourseScope(parentSnap.data() as typeof deptDoc, course.catalogId).assignedYears;
            }
          }
          // Empty = not configured, NOT unrestricted (lib/college/taughtYears.ts).
          if (!allowedYears.includes(targetYear)) {
            return NextResponse.json(
              {
                error: allowedYears.length === 0
                  ? notConfiguredMessage(sectionDept, targetYear, course.name)
                  : `"${sectionDept}" is not assigned to teach Year ${targetYear} for ${course.name}`,
              },
              { status: 400 }
            );
          }
        }
      }
      if (body.courseId != null) {
        updates.courseId = courseId;
        updates.courseName = course.name;
      }
    }

    // The batch currently occupying this year-slot's curriculum regulation -
    // same validation as create (sections/route.ts POST): must be offered
    // (per the course's catalog entry, narrowed to the section's own year)
    // for the year this section actually ends up at. "" / null clears it.
    if (body.classroomNumber !== undefined) {
      // "" / null clears it.
      updates.classroomNumber = body.classroomNumber?.trim().slice(0, 40) || null;
    }

    if (body.regulation !== undefined) {
      let regulation = body.regulation?.trim() || null;
      if (regulation) {
        if (!course) {
          const courseSnap = await db.collection("colleges").doc(session.collegeId).collection("courses").doc(courseId ?? "").get();
          if (!courseSnap.exists) return NextResponse.json({ error: "Course not found. It may have been deleted." }, { status: 404 });
          course = courseSnap.data() as { name: string; durationYears: number; departmentId?: string; catalogId?: string };
        }
        if (!course.catalogId) {
          return NextResponse.json(
            { error: "This course isn't linked to a Course Catalog entry, so it has no regulations to choose from." },
            { status: 400 },
          );
        }
        const catalogSnap = await db.collection("colleges").doc(session.collegeId).collection("courseCatalog").doc(course.catalogId).get();
        const catalogItem = catalogSnap.exists ? (catalogSnap.data() as { regulationBatches?: Record<string, string>; regulations?: string[] }) : null;
        // Resolved from the EFFECTIVE batch's own admission year - the batch
        // this PATCH is setting it to, if it's touching batch, else the
        // section's already-saved one - not from "current session as of
        // now", so the regulation offered always matches the actual batch,
        // the same way the client Edit Section picker resolves it (see
        // hod/sections/[id]/edit/page.tsx's regulationsForBatch). Parsing the
        // raw (not yet duration-normalized) batch string is fine here - only
        // its leading start year matters. Falls back to the year+session
        // resolution only when neither batch parses (legacy free-typed
        // data), reading the college's real current session the same way
        // the client pickers and sections POST do.
        const effectiveBatchRaw = body.batch != null ? body.batch.trim() : (oldSection.batch ?? "");
        const effectiveBatchStart = effectiveBatchRaw ? parseBatchStartYear(effectiveBatchRaw) : null;
        let allowed: string[];
        if (effectiveBatchStart != null) {
          allowed = regulationsForBatchStartYear(catalogItem?.regulationBatches ?? {}, effectiveBatchStart, catalogItem?.regulations);
        } else {
          // Resolved centrally so this honours the college's own academic-year
          // start day, not the April cutoff this used to assume.
          const asOfStartYear = parseAcademicYearStart(
            await resolveCollegeAcademicYear(db, session.collegeId)
          ) ?? currentAcademicStartYear();
          allowed = regulationsForCourseYearByBatch(catalogItem?.regulationBatches ?? {}, targetYear ?? sectionYear, asOfStartYear, catalogItem?.regulations);
        }
        // Case-insensitive, same as sections POST - a section carrying an
        // older/differently-cased stored value (e.g. "r23" from a legacy
        // one-time script, against the catalog's own "R23") would otherwise
        // 400 here even on an edit that doesn't touch Regulation at all,
        // since this field's current value round-trips on every PATCH.
        // Storing the catalog's own canonical casing self-heals it.
        const canonical = allowed.find((r) => r.toLowerCase() === regulation!.toLowerCase());
        if (!canonical) {
          return NextResponse.json(
            { error: `"${regulation}" isn't offered for Year ${targetYear ?? sectionYear} of ${course.name}. Check Settings > Course Catalog.` },
            { status: 400 },
          );
        }
        regulation = canonical;
      }
      updates.regulation = regulation;
    }

    // Reassigning an existing section to a different (sub-)department - e.g.
    // a parent HOD handing a section over to a Sub-HOD to run day to day, or
    // pulling one back. Only within the caller's own department tree for an
    // HOD; Principal/VP/College Office may target any department in the college.
    if (body.departmentId != null) {
      const targetDeptSnap = await db.collection("colleges").doc(session.collegeId).collection("departments").doc(body.departmentId).get();
      if (!targetDeptSnap.exists) return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 404 });
      const targetDept = targetDeptSnap.data() as {
        name?: string; parentDepartmentId?: string; assignedYears?: number[];
        secondaryDepartments?: string[]; courseScopes?: Record<string, DepartmentCourseScope>;
        hasSubDepartments?: boolean; parentRunsOwnSections?: boolean;
      };
      const targetDeptName = targetDept.name ?? "";

      if (hodScope && !canHodEditDepartmentId(hodScope, body.departmentId)) {
        return NextResponse.json({ error: "You can only move sections within your own department or its sub-departments" }, { status: 403 });
      }

      // Same rule as section creation (sections/route.ts POST) - a department
      // flagged "never enrolls students directly" (Department.
      // parentRunsOwnSections === false) must never end up owning a section,
      // whether by creating one there or by reassigning an existing one onto it.
      if (targetDept.hasSubDepartments && targetDept.parentRunsOwnSections === false) {
        return NextResponse.json(
          {
            error: `"${targetDeptName}" doesn't run its own sections - it only organizes its sub-departments. Choose one of its sub-departments instead.`,
          },
          { status: 400 }
        );
      }

      if (course && course.departmentId !== body.departmentId && course.departmentId !== targetDept.parentDepartmentId) {
        return NextResponse.json({ error: "This section's course does not belong to the selected department" }, { status: 400 });
      }

      // Per-course override aware (resolveDepartmentCourseScope), not a direct
      // `assignedYears` read - a target department with a per-course override
      // (e.g. an independent M.Tech run on different years than its shared
      // B.Tech) needs THIS course's own override, not always its flat years.
      let assignedYears = resolveDepartmentCourseScope(targetDept, course?.catalogId).assignedYears;
      // Same sub-department-inherits-its-parent's-years fallback as above.
      if (assignedYears.length === 0 && targetDept.parentDepartmentId) {
        const parentSnap = await db.collection("colleges").doc(session.collegeId)
          .collection("departments").doc(targetDept.parentDepartmentId).get();
        if (parentSnap.exists) {
          assignedYears = resolveDepartmentCourseScope(parentSnap.data() as typeof targetDept, course?.catalogId).assignedYears;
        }
      }
      // Empty = not configured, NOT unrestricted (lib/college/taughtYears.ts).
      if (targetYear != null && !assignedYears.includes(Number(targetYear))) {
        return NextResponse.json(
          {
            error: assignedYears.length === 0
              ? notConfiguredMessage(targetDeptName, targetYear, course?.name)
              : `"${targetDeptName}" is not assigned to teach Year ${targetYear}`,
          },
          { status: 400 }
        );
      }

      // Per-course override aware, same as assignedYears above - a department
      // cross-listed ONLY via courseScopes (the modern per-course shape, not
      // the legacy flat field) previously resolved to [] here, silently
      // clearing secondaryDepartments instead of auto-filling the one branch.
      const availableSecondaryDepts = resolveDepartmentCourseScope(targetDept, course?.catalogId).secondaryDepartments;
      updates.department = targetDeptName;
      updates.secondaryDepartments = availableSecondaryDepts.length === 1 ? [availableSecondaryDepts[0]] : [];
    }

    // Explicit target-branch (secondary department) change from the Edit Section
    // branch picker. The owning department must actually cross-list to the
    // chosen branch (Department.secondaryDepartments) - mirrors the POST
    // validation in sections/route.ts. An explicit choice overrides the
    // auto-derive from the departmentId block above; "" / null clears it.
    if (body.secondaryDepartment !== undefined) {
      const chosen = body.secondaryDepartment?.trim() ?? "";
      if (chosen) {
        const ownerName = (updates.department as string | undefined) ?? sectionDept;
        const ownerSnap = await db.collection("colleges").doc(session.collegeId)
          .collection("departments").where("name", "==", ownerName).limit(1).get();
        const ownerDoc = ownerSnap.empty ? undefined : ownerSnap.docs[0];
        const ownerData = ownerDoc?.data() as
          | { secondaryDepartments?: string[]; courseScopes?: Record<string, DepartmentCourseScope>; parentDepartmentId?: string; managedDepartments?: string[] }
          | undefined;
        // Own configured branches, or a sub-department's inherited parent
        // branches - per-course override aware (resolveDepartmentCourseScope),
        // same fix as the auto-derive block above, for the same reason: a
        // department (or its parent) cross-listed only via courseScopes
        // otherwise resolved to [], rejecting a branch it actually does offer.
        let available = resolveDepartmentCourseScope(ownerData ?? {}, course?.catalogId).secondaryDepartments;
        if (available.length === 0 && ownerData?.parentDepartmentId) {
          const parentSnap = await db.collection("colleges").doc(session.collegeId)
            .collection("departments").doc(ownerData.parentDepartmentId).get();
          available = resolveDepartmentCourseScope(
            (parentSnap.data() as { secondaryDepartments?: string[]; courseScopes?: Record<string, DepartmentCourseScope> } | undefined) ?? {},
            course?.catalogId
          ).secondaryDepartments;
        }
        // Also fold in whatever the owner department (or, for a parent, one of
        // its own sub-departments) fully manages via managedDepartments - same
        // fold-in the POST validation in sections/route.ts and the client's
        // dropdown (secondaryDepartmentOptions, RosterFieldInputs.tsx) already
        // do - see isConfiguredSecondaryDepartment's doc-comment.
        if (ownerDoc) {
          const childSnap = await db.collection("colleges").doc(session.collegeId)
            .collection("departments").where("parentDepartmentId", "==", ownerDoc.id).get();
          const childManaged = childSnap.docs.flatMap((d) => (d.data() as { managedDepartments?: string[] }).managedDepartments ?? []);
          const ownManaged = ownerData?.managedDepartments ?? [];
          if (ownManaged.length > 0 || childManaged.length > 0) {
            available = Array.from(new Set([...available, ...ownManaged, ...childManaged]));
          }
        }
        // `chosen` may itself be a sub-department of one of the available
        // branches (e.g. "ECE-VLSI" under "Electronics and Communication
        // Engineering") - the branch being configured is enough, its own
        // sub-departments don't need to be separately, individually
        // configured too (see isNameOrChildAmong's doc-comment).
        const chosenSnap = await db.collection("colleges").doc(session.collegeId)
          .collection("departments").where("name", "==", chosen).limit(1).get();
        const chosenParentId = chosenSnap.empty
          ? undefined
          : (chosenSnap.docs[0].data() as { parentDepartmentId?: string }).parentDepartmentId;
        const chosenParentName = chosenParentId
          ? (await db.collection("colleges").doc(session.collegeId).collection("departments").doc(chosenParentId).get())
              .data()?.name as string | undefined
          : undefined;
        if (!isNameOrChildAmong(available, chosen, chosenParentName)) {
          return NextResponse.json(
            { error: `"${chosen}" is not one of this department's configured secondary departments` },
            { status: 400 }
          );
        }
        updates.secondaryDepartments = [chosen];
      } else {
        updates.secondaryDepartments = [];
      }
    }

    if (body.name != null) updates.name = body.name.trim().toUpperCase();
    if (body.year != null) updates.year = Number(body.year);
    if (body.batch != null) {
      // Same normalization as create (sections/route.ts POST): a parseable
      // admission year is rewritten against this course's own durationYears
      // rather than trusting whatever end year the client sent; anything
      // that doesn't parse is kept as-is.
      const parsedBatchStart = parseBatchStartYear(body.batch.trim());
      if (parsedBatchStart != null) {
        if (!course) {
          const batchCourseId = courseId ?? "";
          const courseSnap = await db.collection("colleges").doc(session.collegeId).collection("courses").doc(batchCourseId).get();
          if (!courseSnap.exists) return NextResponse.json({ error: "Course not found. It may have been deleted." }, { status: 404 });
          course = courseSnap.data() as { name: string; durationYears: number; departmentId?: string; catalogId?: string };
        }
        updates.batch = deriveBatch(parsedBatchStart, course.durationYears);
      } else {
        updates.batch = body.batch.trim();
      }
    }
    if (body.studentCount != null) updates.studentCount = Math.max(0, Number(body.studentCount));
    if ("facultyInchargeUid" in body) {
      // Office-Only Faculty can't be a class in-charge (lib/faculty/officeOnly.ts).
      if (body.facultyInchargeUid) {
        const officeOnly = await officeOnlyBlock(db, session.collegeId, { facultyId: body.facultyInchargeUid });
        if (officeOnly) return NextResponse.json({ error: officeOnly, code: "OFFICE_ONLY" }, { status: 409 });
      }
      // See sections/route.ts POST - the picker supplies a FacultyMember doc
      // id, but this field is read by comparing against the login uid.
      updates.facultyInchargeUid = body.facultyInchargeUid
        ? await resolveLoginUidForFacultyMember(db, session.collegeId, body.facultyInchargeUid)
        : null;
    }
    if (body.facultyInchargeName != null) updates.facultyInchargeName = body.facultyInchargeName;

    // Same identity rule as create (sections/route.ts POST): renaming or moving
    // a section must not land it on top of an existing one - department + course
    // + year + name + cross-listed branch. Skips itself.
    const finalDepartment = (updates.department as string | undefined) ?? sectionDept;
    const finalName = (updates.name as string | undefined) ?? (oldSection.name ?? "");
    const finalYear = (updates.year as number | undefined) ?? (oldSection.year ?? 0);
    const finalCourseId = (updates.courseId as string | undefined) ?? (snap.data() as { courseId?: string }).courseId ?? "";
    const finalSecondary = (
      "secondaryDepartments" in updates
        ? (updates.secondaryDepartments as string[])
        : ((snap.data() as { secondaryDepartments?: string[] }).secondaryDepartments ?? [])
    )[0]?.toLowerCase() ?? "";
    if (finalDepartment && finalCourseId && finalName) {
      const siblingSnap = await db.collection("colleges").doc(session.collegeId).collection("sections")
        .where("department", "==", finalDepartment)
        .where("courseId", "==", finalCourseId)
        .where("year", "==", finalYear)
        .get();
      const clash = siblingSnap.docs.some((d) => {
        if (d.id === id) return false;
        const s = d.data() as { name?: string; secondaryDepartments?: string[] };
        return (s.name ?? "").toUpperCase() === finalName
          && (s.secondaryDepartments?.[0] ?? "").toLowerCase() === finalSecondary;
      });
      if (clash) {
        return NextResponse.json(
          { error: `Section ${finalName} already exists for ${finalDepartment} Year ${finalYear}.` },
          { status: 409 }
        );
      }
    }

    // A rename is carried to every record by the rename engine (lib/sections/sectionRename.ts): students, fee
    // accounts, attendance, marks, permissions ... - not just by the student move below. A rename that stopped part-way
    // (`pendingRename`) must be finished first (Retry = the same name again); nothing else may change the section's
    // identity meanwhile. A case-only change ("cse-a" -> "CSE-A") is a rename too: the stored copies match exactly.
    const pending = oldSection.pendingRename;
    const moving = ("department" in updates && updates.department !== sectionDept)
      || ("year" in updates && updates.year !== sectionYear)
      || ("courseId" in updates && updates.courseId !== oldSection.courseId);
    if (pending && (finalName !== pending.to || moving)) {
      return NextResponse.json(
        { error: pendingMessage(pending.to), code: "RENAME_PENDING", pendingRename: { from: pending.from, to: pending.to } },
        { status: 409 }
      );
    }
    const renameTo = pending ? pending.to : finalName && finalName !== (oldSection.name ?? "") ? finalName : undefined;
    // The rename engine does every rename (students first, the section's own name last). With a move, the records are
    // moved first under the old name and renamed afterwards.
    const renameByEngine = renameTo !== undefined && !!(pending?.from ?? oldSection.name);
    if (renameByEngine) delete updates.name;

    // Dual-write (department-id migration Phase 1): ids next to the names being
    // written. An emptied cross-list also clears its id array so the two never
    // disagree.
    const deptIndex = await loadDepartmentIndex(db, session.collegeId);
    const stampedUpdates: Record<string, unknown> = stampDepartmentIds(updates, deptIndex);
    if (Array.isArray(updates.secondaryDepartments) && updates.secondaryDepartments.length === 0) {
      stampedUpdates.secondaryDepartmentIds = [];
    }

    const newDepartment = (updates.department as string | undefined) ?? sectionDept;
    const newName = (updates.name as string | undefined) ?? (oldSection.name ?? "");
    const newYear = (updates.year as number | undefined) ?? (oldSection.year ?? 0);
    const newCourseId = (updates.courseId as string | undefined) ?? oldSection.courseId;

    // A move to another department / year / course / branch carries every record of the section
    // (lib/sections/sectionRelocate.ts); the section's own identity is written last.
    const fromDims = dimsOf(snap.data() as Record<string, unknown>);
    const toDims = dimsOf({ ...(snap.data() as Record<string, unknown>), ...stampedUpdates });
    const relocating = isSectionMove(fromDims, toDims);
    if (stopped && (relocating || renameTo !== undefined)) {
      return NextResponse.json(
        { error: "A move of this section is not finished. Choose Retry to finish it first.", code: "MOVE_PENDING", pendingMove: { to: stopped.to } },
        { status: 409 },
      );
    }
    if (body.dryRun) {
      if (!relocating) return NextResponse.json({ preview: null });
      const target = { sectionId: id, ref, name: oldSection.name ?? "", from: fromDims, to: toDims };
      const [result, warnings] = await Promise.all([
        previewSectionMove(db, session.collegeId, target, deptIndex),
        curriculumWarnings(db, session.collegeId, target),
      ]);
      return NextResponse.json({ preview: { students: result.students, records: result.records, warnings } });
    }

    let moved: MoveResult | null = null;
    if (relocating) {
      // Everything that is not the section's identity is saved now; the rest waits for the records.
      const waiting = new Set<string>([...MOVE_SECTION_FIELDS, "name"]);
      const sectionUpdates = Object.fromEntries(Object.entries(stampedUpdates).filter(([k]) => waiting.has(k) && k !== "name"));
      let move: PendingMove;
      try {
        move = await startSectionMove(db, session.collegeId, id, {
          from: fromDims, to: toDims, sectionUpdates, byUid: session.uid, byName: session.email || session.role,
          ...(renameTo !== undefined ? { renameTo } : {}),
        });
      } catch (err) {
        if (err instanceof SectionKeyTakenError) {
          return NextResponse.json({ error: `Section ${finalName} already exists for ${finalDepartment} Year ${finalYear}.` }, { status: 409 });
        }
        if (err instanceof Error && err.message === "SECTION_BUSY") {
          return NextResponse.json({ error: "Unable to save the section. An earlier change to it is not finished." }, { status: 409 });
        }
        throw err;
      }
      const others = Object.entries(stampedUpdates).filter(([k]) => !waiting.has(k));
      if (others.some(([k]) => k !== "updatedAt")) await ref.update(Object.fromEntries(others));
      const done = await finishMove(db, session.collegeId, id);
      if (!done) return moveNotFinished(move.to);
      moved = done.result;
      await afterMove(db, session.collegeId, id, { uid: session.uid, name: session.email || session.role }, done.move, done.result);
    } else {
      await ref.update(stampedUpdates);
    }
    const identityChanged = relocating;

    const actor = { uid: session.uid, name: session.email || session.role };
    const auditUpdate = (currentName: string) => writeAuditLogSafe(db, session.collegeId, {
      action: "SECTION_UPDATED",
      performedBy: session.uid,
      performedByName: actor.name,
      targetId: id,
      details: {
        fields: [...Object.keys(updates).filter((k) => k !== "updatedAt"), ...(renameByEngine ? ["name"] : [])],
        from: { name: oldSection.name, department: sectionDept, year: oldSection.year, courseId: oldSection.courseId },
        to: { name: currentName, department: newDepartment, year: newYear, courseId: newCourseId },
        studentsMoved: identityChanged,
      },
    });

    let renamed: { from: string; to: string; counts: SectionRenameCounts } | null = null;
    if (renameTo !== undefined && renameByEngine) {
      let plan: RenamePlan | null;
      try {
        plan = await startSectionRename(db, session.collegeId, id, renameTo, actor);
      } catch (err) {
        if (err instanceof SectionKeyTakenError) {
          await auditUpdate(newName);
          return NextResponse.json({ error: `Section ${renameTo} already exists for ${finalDepartment} Year ${finalYear}.` }, { status: 409 });
        }
        if (err instanceof SectionRenamePendingError) {
          await auditUpdate(newName);
          return NextResponse.json({ error: pendingMessage(err.pendingTo), code: "RENAME_PENDING" }, { status: 409 });
        }
        throw err;
      }
      if (plan) {
        const counts = await finishRename(db, session.collegeId, plan, actor);
        if (!counts) {
          await auditUpdate(newName);
          return NextResponse.json(
            {
              error: `Unable to finish renaming the section to ${plan.to}. Nothing has been lost; choose Retry to finish it.`,
              code: "RENAME_NOT_FINISHED",
              pendingRename: { from: plan.from, to: plan.to },
            },
            { status: 500 }
          );
        }
        renamed = { from: plan.from, to: plan.to, counts };
      }
    }
    const currentName = renamed?.to ?? newName;

    // A new class in-charge takes over today's gate passes of the section's students (their passes carry the
    // section's name, which is the new one after a rename).
    if ("facultyInchargeUid" in updates && updates.facultyInchargeUid !== (snap.data() as { facultyInchargeUid?: string | null }).facultyInchargeUid) {
      await syncGatePasses(db, session.collegeId, (p) => (p.section === oldSection.name || p.section === currentName) && p.year === oldSection.year);
    }
    await auditUpdate(currentName);
    if (renamed) {
      await writeAuditLogSafe(db, session.collegeId, {
        action: "SECTION_RENAMED",
        performedBy: session.uid,
        performedByName: actor.name,
        targetId: id,
        details: {
          from: renamed.from,
          to: renamed.to,
          department: newDepartment,
          year: newYear,
          students: renamed.counts.students,
          records: renamed.counts.records,
          legacyAssignmentsAmbiguous: renamed.counts.legacyAssignmentsAmbiguous,
        },
      });
    }
    return NextResponse.json({
      success: true,
      ...(moved ? { moved: movedSummary(moved) } : {}),
      ...(renamed
        ? {
            renamed: {
              from: renamed.from,
              to: renamed.to,
              students: renamed.counts.students,
              records: totalRecords(renamed.counts),
              legacyAssignmentsAmbiguous: renamed.counts.legacyAssignmentsAmbiguous,
            },
          }
        : {}),
    });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[sections/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // HOD-managed (own dept + sub-departments + managed branches); Super Admin
    // override. Ownership within the HOD's tree is enforced further below.
    const session = await requireCollegeMember("HOD", "SUPER_ADMIN");
    // A critical delete: the person's own password again (lib/auth/passwordConfirm.ts).
    const passwordRefused = await requirePasswordConfirm(request, session.uid);
    if (passwordRefused) return passwordRefused;
    const { id } = await params;

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("sections").doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });

    const data = snap.data() as { department?: string; name?: string; year?: number; courseId?: string; secondaryDepartments?: string[] };

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!(await assertHodOwnsSection(db, session.collegeId, scope, data.department ?? "", data.year ?? 0, data.courseId))) {
        return NextResponse.json({ error: "You can only delete sections in your own department" }, { status: 403 });
      }
    }

    if (snap.get("pendingMove")) {
      return NextResponse.json({ error: "A move of this section is not finished. Choose Retry to finish it first." }, { status: 409 });
    }

    // Students are keyed by (department, section name, year, courseId) - see
    // StudentRecord.courseId's doc-comment - so a department can run a
    // same-named section under more than one course (e.g. a B.Tech
    // "PHYSICS-IT-A" and an independent M.Tech "PHYSICS-IT-A"). Without
    // scoping by this section's own courseId, an empty M.Tech section would
    // be blocked from deletion by students actually enrolled in the
    // same-named B.Tech section (and vice versa) - mirrors the PATCH
    // handler's withOldCourseId above.
    const withCourseId = (q: FirebaseFirestore.Query) =>
      data.courseId ? q.where("courseId", "==", data.courseId) : q;
    const [enrolledPrimarySnap, enrolledSecondarySnap, siblingSnap] = await Promise.all([
      withCourseId(
        db.collection("colleges").doc(session.collegeId).collection("students")
          .where("department", "==", data.department ?? "")
          .where("section", "==", data.name ?? "")
          .where("year", "==", data.year ?? 0)
      ).limit(1).get(),
      // A shared-first-year student sitting in this section stays filed under
      // their common department (department preserved until promotion - see
      // students/[id] PATCH) with secondaryDepartment naming this section's
      // real branch instead - the primary-only check above misses them
      // entirely, which would let a section full of live students be deleted
      // outright. Catch them too.
      withCourseId(
        db.collection("colleges").doc(session.collegeId).collection("students")
          .where("secondaryDepartment", "==", data.department ?? "")
          .where("section", "==", data.name ?? "")
          .where("year", "==", data.year ?? 0)
      ).limit(1).get(),
      db.collection("colleges").doc(session.collegeId).collection("sections")
        .where("department", "==", data.department ?? "")
        .where("courseId", "==", data.courseId ?? "")
        .where("year", "==", data.year ?? 0)
        .get(),
    ]);

    // A section with students normally can't be deleted (it looks like dropping
    // an in-use class). The exception is an EXACT duplicate: students are keyed
    // by (department, section name, year), not this doc id, so an identical twin
    // still covers them - deleting the extra copy orphans nobody. So block only
    // when the section has students AND no identical twin exists. This is what
    // lets a mistakenly-created duplicate be cleaned up from the UI.
    const secondary = (data.secondaryDepartments?.[0] ?? "").toLowerCase();
    const hasTwin = siblingSnap.docs.some((d) => {
      if (d.id === id) return false;
      const s = d.data() as { name?: string; secondaryDepartments?: string[] };
      return (s.name ?? "").toUpperCase() === (data.name ?? "").toUpperCase()
        && (s.secondaryDepartments?.[0] ?? "").toLowerCase() === secondary;
    });
    if ((!enrolledPrimarySnap.empty || !enrolledSecondarySnap.empty) && !hasTwin) {
      return NextResponse.json(
        { error: "Cannot delete a section that has students. Remove all students first." },
        { status: 409 }
      );
    }

    // A section that has been taught has attendance sessions (and maybe internal
    // marks) hanging off it. Deleting it would orphan that record for good, so
    // it is refused - see lib/sections/sectionDeletion.ts.
    const historyMessage = sectionHistoryMessage(await findSectionHistory(db, session.collegeId, id));
    if (historyMessage) {
      return NextResponse.json({ error: historyMessage }, { status: 409 });
    }

    // A section owns its own teachingAssignments/timetableSlots/timetableDraft
    // (all keyed by sectionId, unreachable any other way) - left behind
    // otherwise as orphans referencing a sectionId that no longer exists, the
    // same class of bug scripts/cleanup-orphaned-timetable-slots.mjs was
    // written to clean up for assignment deletion, which already cascades
    // this way - see teaching-assignments/[id]/route.ts DELETE. Children go
    // first and the section last, one committed chunk at a time, so a failure
    // leaves the section standing to be retried instead of stranding them.
    const removed = await cascadeDeleteSection(db, session.collegeId, id);

    await writeAuditLogSafe(db, session.collegeId, {
      action: "SECTION_DELETED",
      performedBy: session.uid,
      performedByName: session.email || session.role,
      targetId: id,
      details: {
        name: data.name, department: data.department, year: data.year, courseId: data.courseId,
        removedTeachingAssignments: removed.teachingAssignments,
        removedTimetableSlots: removed.timetableSlots,
        removedTimetableDrafts: removed.timetableDrafts,
      },
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[sections/[id] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
