export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireCollegeMember, isDepartmentOffice } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import {
  findBranchClaimConflicts,
  branchClaimConflictMessage,
  type DepartmentClaimRow,
} from "@/lib/departments/managedBranches";
import { validateAssignedYears, validateSecondaryDepartmentNames, ensureAssignedYearsOpen } from "@/lib/departments/courseScopeValidation";
import { cascadeSectionCodeRename } from "@/lib/departments/sectionCodeRename";
import { cascadeDepartmentRename } from "@/lib/departments/renameCascade";
import { checkYearsEdit } from "@/lib/departments/yearDependents";
import { canonicalDepartmentCode, canonicalDepartmentName, findDepartmentConflict } from "@/lib/departments/resolve";
import { claimDepartmentKeys, departmentKeyConflictMessage, releaseDepartmentKeys } from "@/lib/departments/departmentKeys";
import { assignSeat, ensureHodSeatForDepartment, hodSeatHoldersByDepartment, renameDepartmentSeat, retireDepartmentSeat, SeatError, seatsCol } from "@/lib/roles/seats";
import { canAssignSeat } from "@/lib/roles/seatRoles";
import { forgetHeldRoles } from "@/lib/auth/liveRoles";
import { resolveDepartmentCourseSelections, type DepartmentCourseSelection, type ResolvedDepartmentCourse } from "@/lib/departments/courseSelections";
import { syncNeighbourLinksForCollege } from "@/lib/departments/neighbourLinks";
import { deriveDepartmentRole, type RoleInput } from "@/lib/departments/departmentRole";
import { requirePasswordConfirm } from "@/lib/auth/passwordConfirm";

// Phase 2: purely informative. Re-derives the department's role/contradiction
// flags (deriveDepartmentRole) from the FRESH post-write state and returns a
// human-readable warning string when one of Phase 0's known contradictions
// (e.g. a GHOST that also claims its own Years Taught) would newly apply.
// Never blocks, never rejects, never changes the write that already
// committed - see Department.departmentRole's own doc-comment (src/types/
// core.ts) for why this field is advisory-only everywhere it's consumed.
async function departmentRoleWarning(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  deptId: string
): Promise<string | undefined> {
  const snap = await db.collection("colleges").doc(collegeId).collection("departments").get();
  const all = snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as ({ id: string } & RoleInput)[];
  const dept = all.find((d) => d.id === deptId);
  if (!dept) return undefined;
  const { flags } = deriveDepartmentRole(dept, all);
  if (flags.length === 0) return undefined;
  return `This department may be misconfigured (${flags.join(", ")}) - run scripts/audit-department-roles.mjs for details. Nothing was blocked; review when convenient.`;
}

// yyyy-mm-dd, the same shape StudentRecord.dateOfBirth already uses.
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET() {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD", "COLLEGE_OFFICE", "ACCOUNTS", "COLLEGE_ACCOUNTS", "PANEL_MEMBER", "COLLEGE_STAFF", "EXAM_CELL", "ACADEMICS", "FINANCE", "HR");

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const [snap, hodSnap, seatHolders] = await Promise.all([
      collegeRef.collection("departments").orderBy("name").get(),
      collegeRef.collection("users").where("role", "==", "HOD").get(),
      hodSeatHoldersByDepartment(db, session.collegeId),
    ]);

    // The HOD of a department is whoever sits in its HOD seat (see
    // types/roleSeats.ts) - that is authoritative, and the department's own
    // hodUid/hodName is just kept in step with it here. Only a department with
    // no seat yet (one that predates seats) falls back to the old rule of
    // matching HOD-role logins by department name; with more than one HOD login
    // claiming a department that is left untouched rather than guessed.
    const hodByDepartment = new Map<string, { uid: string; name: string }>();
    const ambiguousDepartments = new Set<string>();
    for (const doc of hodSnap.docs) {
      const data = doc.data() as { department?: string; departments?: string[]; name?: string };
      const depts = (data.departments && data.departments.length > 0 ? data.departments : [data.department ?? ""])
        .map((d) => d.trim())
        .filter(Boolean);
      for (const dept of depts) {
        const existing = hodByDepartment.get(dept);
        if (existing && existing.uid !== doc.id) ambiguousDepartments.add(dept);
        else hodByDepartment.set(dept, { uid: doc.id, name: data.name ?? "" });
      }
    }

    const departments = await Promise.all(
      snap.docs.map(async (d) => {
        const data = d.data() as { name?: string; hodUid?: string; hodName?: string };
        const name = data.name?.trim() ?? "";

        const seat = seatHolders.get(d.id);
        if (seat) {
          if (seat.uid !== (data.hodUid ?? "") || seat.name !== (data.hodName ?? "")) {
            await d.ref.update({ hodUid: seat.uid, hodName: seat.name, updatedAt: new Date() }).catch(() => {});
          }
          return { id: d.id, ...data, hodUid: seat.uid, hodName: seat.name };
        }

        const actualHod = ambiguousDepartments.has(name) ? undefined : hodByDepartment.get(name);
        if (actualHod && actualHod.uid !== data.hodUid) {
          await d.ref.update({ hodUid: actualHod.uid, hodName: actualHod.name, updatedAt: new Date() }).catch(() => {});
          return { id: d.id, ...data, hodUid: actualHod.uid, hodName: actualHod.name };
        }
        if (!actualHod && data.hodUid && !ambiguousDepartments.has(name)) {
          await d.ref.update({ hodUid: "", hodName: "", updatedAt: new Date() }).catch(() => {});
          return { id: d.id, ...data, hodUid: "", hodName: "" };
        }
        return { id: d.id, ...data };
      })
    );

    return NextResponse.json({ departments });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/departments GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD");

    const body = (await readJsonBody(request)) as {
      name: string;
      code: string;
      hodUid?: string;
      hodName?: string;
      hasSubDepartments?: boolean;
      parentRunsOwnSections?: boolean;
      parentDepartmentId?: string;
      secondaryDepartments?: string[];
      managedDepartments?: string[];
      assignedYears?: number[];
      commonYearStart?: string;
      commonYearEnd?: string;
      // "Freshman's Department" - the Principal's explicit answer to the
      // shared-first-year question. See Department.isFreshman's doc-comment
      // (src/types/core.ts) and isCommonYearDepartment
      // (src/lib/college/academicStructure.ts). Principal/VP/SUPER_ADMIN only,
      // same tier as assignedYears below.
      isFreshman?: boolean;
      // Required (at least one) when a Principal/VP/Super Admin creates a
      // top-level department - each entry becomes this department's own Course
      // doc, so it shows up under that course in the Courses module. Ignored
      // for an HOD's sub-department, which inherits its parent's courses.
      courses?: DepartmentCourseSelection[];
    };

    const { name, code } = body;

    if (!name || !code) {
      return NextResponse.json({ error: "Name and code are required" }, { status: 400 });
    }

    const collegeId = session.collegeId;
    const db = getAdminDb();
    const now = new Date();

    // Years taught can now be set at creation (it used to be edit-only), so a
    // Principal configuring e.g. a shared first-year department gets it right
    // in one step rather than creating it and immediately editing it.
    let assignedYears: number[] | undefined;
    if (body.assignedYears !== undefined) {
      if (!Array.isArray(body.assignedYears)) {
        return NextResponse.json({ error: "assignedYears must be an array" }, { status: 400 });
      }
      assignedYears = Array.from(new Set(body.assignedYears.map(Number).filter((y) => Number.isFinite(y))));
      const yearsError = await validateAssignedYears(db, collegeId, assignedYears);
      if (yearsError) return NextResponse.json({ error: yearsError }, { status: 400 });
    }

    // Approximate period the shared first year runs for. Advisory only - it
    // gives the Principal's cohort-advance screen its context, and never gates
    // a write.
    const commonYearStart = body.commonYearStart?.trim() || undefined;
    const commonYearEnd = body.commonYearEnd?.trim() || undefined;
    for (const [label, value] of [["commonYearStart", commonYearStart], ["commonYearEnd", commonYearEnd]] as const) {
      if (value !== undefined && !DATE_RE.test(value)) {
        return NextResponse.json({ error: `${label} must be a yyyy-mm-dd date` }, { status: 400 });
      }
    }
    if (commonYearStart && commonYearEnd && commonYearEnd < commonYearStart) {
      return NextResponse.json({ error: "First-year period end must be on or after its start" }, { status: 400 });
    }

    // Department name and code are the join keys the whole scoping model relies
    // on: getHodDepartmentScope resolves an HOD to their department BY NAME
    // (where("name","==",name).limit(1)), and sections/students store the
    // department as that name string. Two departments sharing a name would make
    // a section under either visible to the other's HOD, so names must be unique
    // per college. Codes must be unique too - they seed batch IDs and reports
    // (the import route already enforces this; the manual add didn't). Match is
    // case-insensitive. This is the single read the secondary/managed blocks
    // below reuse instead of re-fetching the collection.
    // Unique per college on the NORMALISED name/code (case, spacing, NBSP
    // insensitive; a name may not equal another department's code either) - see
    // resolve.ts. This early read gives a clean 409; the authoritative,
    // race-free check is the lock-doc claim inside the write transaction below.
    const trimmedName = canonicalDepartmentName(name);
    const upperCode = canonicalDepartmentCode(code);
    if (!trimmedName || !upperCode) {
      return NextResponse.json({ error: "Name and code are required" }, { status: 400 });
    }
    const existingDeptsSnap = await db.collection("colleges").doc(collegeId).collection("departments").get();
    const createConflict = findDepartmentConflict(
      existingDeptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as { name?: string; code?: string }) })),
      { name: trimmedName, code: upperCode }
    );
    if (createConflict) return NextResponse.json({ error: createConflict.message }, { status: 409 });
    const deptByName = new Map(
      existingDeptsSnap.docs.map((d) => [(d.data() as { name?: string }).name ?? "", d.data() as { parentDepartmentId?: string }])
    );

    // Cross-listing can be set on either a top-level department (by
    // Principal/VP) or a sub-department (by its parent's HOD, right here at
    // sub-department creation). The target may be a top-level department or
    // one of its sub-departments (e.g. feeding "ECE-VLSI" specifically, for
    // students admitted straight into that specialization) - see
    // validateSecondaryDepartmentNames's own doc-comment. A department can
    // cross-list to more than one other department (e.g. a shared first-year
    // department feeding both CSE and ECE).
    let secondaryDepartments: string[] = [];
    if (body.secondaryDepartments && body.secondaryDepartments.length > 0) {
      const names = Array.from(new Set(body.secondaryDepartments.map((s) => s.trim()).filter(Boolean)));
      const secError = validateSecondaryDepartmentNames(names, trimmedName, deptByName);
      if (secError) return NextResponse.json({ error: secError }, { status: 400 });
      secondaryDepartments = names;
    }

    // Grouped/managed branches: the departments this (sub-)department's HOD gets
    // FULL control of. Same validation as secondaryDepartments - the target must
    // be an existing department - but a different field with different meaning
    // (full management vs view-only cross-listing), so it's resolved into the
    // sub-HOD's editable scope.
    //
    // A sub-department is a legitimate target, exactly as it already is for
    // secondaryDepartments (which never rejected one - e.g. cross-listing to
    // "ECE - VLSI" specifically). These two fields describe the same branches
    // from two sides: the Principal cross-lists the parent's branches, then its
    // HOD divides those same branches among its sub-departments. Rejecting a
    // sub-department here made that impossible whenever the Principal had
    // cross-listed one, which is now the norm - a department that organises its
    // own sub-departments and runs no sections is represented by those children
    // everywhere it is offered (replaceNoOwnSectionsParents).
    let managedDepartments: string[] = [];
    if (body.managedDepartments && body.managedDepartments.length > 0) {
      const names = Array.from(new Set(body.managedDepartments.map((s) => s.trim()).filter(Boolean)));
      if (names.includes(trimmedName)) {
        return NextResponse.json({ error: "Managed department must be different from this department" }, { status: 400 });
      }
      const byName = deptByName;
      for (const mName of names) {
        const mDept = byName.get(mName);
        if (!mDept) {
          return NextResponse.json({ error: `Managed department "${mName}" not found` }, { status: 400 });
        }
      }
      // A branch may be grouped under only ONE sub-department - see
      // src/lib/departments/managedBranches.ts. Re-checked inside the
      // transaction below so two concurrent creates can't both claim it.
      const conflicts = findBranchClaimConflicts(
        existingDeptsSnap.docs.map((d) => ({ ...(d.data() as DepartmentClaimRow), id: d.id })),
        names
      );
      if (conflicts.length > 0) {
        return NextResponse.json({ error: branchClaimConflictMessage(conflicts) }, { status: 409 });
      }
      managedDepartments = names;
    }

    // An HOD may only create a sub-department under their own department,
    // and only when their Principal has enabled sub-departments for it -
    // this is what "sub-HOD" management looks like: it's just this same
    // POST, scoped to a parentDepartmentId the caller owns.
    let parentDepartmentId: string | undefined;
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, collegeId, session.uid);
      if (!body.parentDepartmentId || !scope.ownDepartmentIds.includes(body.parentDepartmentId)) {
        return NextResponse.json({ error: "You can only add sub-departments under your own department" }, { status: 403 });
      }
      const ownDeptSnap = await db.collection("colleges").doc(collegeId).collection("departments").doc(body.parentDepartmentId).get();
      if (!(ownDeptSnap.data() as { hasSubDepartments?: boolean } | undefined)?.hasSubDepartments) {
        return NextResponse.json({ error: "Sub-departments are not enabled for your department" }, { status: 403 });
      }
      parentDepartmentId = body.parentDepartmentId;
    }

    // A top-level department can't exist without a course - resolved (and
    // fully validated) before anything is written.
    let newCourses: ResolvedDepartmentCourse[] = [];
    if (session.role !== "HOD") {
      const resolved = await resolveDepartmentCourseSelections(db, collegeId, body.courses);
      if ("error" in resolved) return NextResponse.json({ error: resolved.error }, { status: 400 });
      newCourses = resolved.courses;
    }

    const deptsColl = db.collection("colleges").doc(collegeId).collection("departments");
    const docData = {
      collegeId,
      name: trimmedName,
      code: upperCode,
      // The HOD is appointed afterwards from Role Assignments (every department
      // gets an empty HOD seat below) - never set at creation.
      hodUid: "",
      hodName: "",
      isActive: true,
      ...(parentDepartmentId ? { parentDepartmentId } : {}),
      ...(session.role !== "HOD" && body.hasSubDepartments ? { hasSubDepartments: true } : {}),
      // Only meaningful alongside hasSubDepartments - same tier/pattern
      // (Principal/VP/SUPER_ADMIN only). See Department.parentRunsOwnSections's
      // own doc-comment (src/types/core.ts) for why unset defaults to true.
      ...(session.role !== "HOD" && body.hasSubDepartments && typeof body.parentRunsOwnSections === "boolean"
        ? { parentRunsOwnSections: body.parentRunsOwnSections }
        : {}),
      // Years taught and the shared-first-year period are Principal/VP territory,
      // exactly as they are on PATCH - an HOD creating a sub-department here
      // can set its Sub-HOD and grouping, nothing that redefines the academic
      // calendar. Stripped rather than rejected so the sub-department flow
      // (hod/settings/sub-departments) keeps working unchanged.
      ...(session.role !== "HOD" && assignedYears !== undefined ? { assignedYears } : {}),
      ...(session.role !== "HOD" && commonYearStart !== undefined ? { commonYearStart } : {}),
      ...(session.role !== "HOD" && commonYearEnd !== undefined ? { commonYearEnd } : {}),
      // Same tier as the academic-calendar fields above: only a Principal/VP/
      // Super Admin decides whether this department is the shared first-year
      // one, never the HOD creating a sub-department. Left UNSET (rather than
      // written as false) when the client says nothing, so the department falls
      // back to the inferred rule exactly like every pre-existing one.
      ...(session.role !== "HOD" && typeof body.isFreshman === "boolean"
        ? { isFreshman: body.isFreshman }
        : {}),
      ...(secondaryDepartments.length > 0 ? { secondaryDepartments } : {}),
      ...(managedDepartments.length > 0 ? { managedDepartments } : {}),
      // Same per-catalog shape college/courses POST writes: this department's
      // own Years Taught + cross-listing for each course it was created with.
      ...(newCourses.length > 0
        ? {
            courseScopes: Object.fromEntries(
              newCourses.map((c) => [c.catalogId, { assignedYears: c.assignedYears, secondaryDepartments }])
            ),
          }
        : {}),
      createdAt: now,
      updatedAt: now,
    };

    const coursesColl = db.collection("colleges").doc(collegeId).collection("courses");
    const writeNewCourses = (
      write: (courseRef: FirebaseFirestore.DocumentReference, data: Record<string, unknown>) => void,
      departmentId: string
    ) => {
      for (const c of newCourses) {
        write(coursesColl.doc(), {
          collegeId,
          departmentId,
          catalogId: c.catalogId,
          name: c.name,
          code: c.code,
          durationYears: c.durationYears,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        });
      }
    };

    // The department, its courses and its name/code lock docs are written in one
    // transaction: a department is never left behind without the course(s) it was
    // required to have, and two concurrent creates of the same name/code can't
    // both succeed (the second finds the first's lock doc and aborts). The
    // branch-claim re-check (a branch may be grouped under only ONE sub-department)
    // rides in the same transaction, as before.
    const keysColl = db.collection("colleges").doc(collegeId).collection("departmentKeys");
    const ref = deptsColl.doc();
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(deptsColl);
      const freshRows = fresh.docs.map((d) => ({ id: d.id, ...(d.data() as { name?: string; code?: string }) }));
      const txConflict = findDepartmentConflict(freshRows, { name: trimmedName, code: upperCode });
      if (txConflict) throw new Error(`DEPARTMENT_KEY_TAKEN:${txConflict.field}:${txConflict.message}`);
      if (managedDepartments.length > 0) {
        const conflicts = findBranchClaimConflicts(
          fresh.docs.map((d) => ({ ...(d.data() as DepartmentClaimRow), id: d.id })),
          managedDepartments
        );
        if (conflicts.length > 0) throw new Error(`BRANCH_CLAIMED:${branchClaimConflictMessage(conflicts)}`);
      }
      await claimDepartmentKeys(tx, keysColl, deptsColl, ref.id, { name: trimmedName, code: upperCode });
      tx.set(ref, docData);
      writeNewCourses((r, d) => tx.set(r, d), ref.id);
    });

    // Every department has an HOD seat from the start, empty until someone is
    // appointed to it in Role Assignments.
    await ensureHodSeatForDepartment(db, collegeId, { id: ref.id, name: trimmedName }, { uid: session.uid, name: session.role === "HOD" ? "HOD" : "Principal" })
      .catch((e) => console.error("[college/departments POST] HOD seat creation failed:", e));

    // A new department can arrive with managedDepartments already set -
    // resync the advisory neighbourLinks mirror (src/lib/departments/
    // neighbourLinks.ts) for the whole college. Best-effort, same pattern as
    // the HOD seat creation above - never blocks or undoes the create.
    if (managedDepartments.length > 0) {
      await syncNeighbourLinksForCollege(db, collegeId)
        .catch((e) => console.error("[college/departments POST] neighbourLinks resync failed:", e));
    }

    await db
      .collection("colleges")
      .doc(collegeId)
      .collection("auditLogs")
      .add({
        collegeId,
        action: "DEPARTMENT_CREATED" as string,
        performedBy: session.uid,
        performedByName: session.role === "HOD" ? "HOD" : "Principal",
        targetId: ref.id,
        details: {
          name,
          code,
          ...(parentDepartmentId ? { parentDepartmentId } : {}),
          ...(newCourses.length > 0 ? { courses: newCourses.map((c) => c.name) } : {}),
        },
        timestamp: now,
      });

    const roleWarning = await departmentRoleWarning(db, collegeId, ref.id).catch(() => undefined);
    return NextResponse.json({ deptId: ref.id, ...(roleWarning ? { warning: roleWarning } : {}) }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (err instanceof Error && err.message.startsWith("BRANCH_CLAIMED:")) {
      return NextResponse.json({ error: err.message.slice("BRANCH_CLAIMED:".length) }, { status: 409 });
    }
    const keyConflict = departmentKeyConflictMessage(err);
    if (keyConflict) return NextResponse.json({ error: keyConflict }, { status: 409 });
    console.error("[college/departments POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD");
    // A critical delete: the person's own password again (lib/auth/passwordConfirm.ts).
    const passwordRefused = await requirePasswordConfirm(request, session.uid);
    if (passwordRefused) return passwordRefused;
    const { searchParams } = new URL(request.url);
    const deptId = searchParams.get("deptId");
    if (!deptId) {
      return NextResponse.json({ error: "deptId required" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeId = session.collegeId;
    const deptRef = db.collection("colleges").doc(collegeId).collection("departments").doc(deptId);
    const deptSnap = await deptRef.get();
    if (!deptSnap.exists) {
      return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 404 });
    }
    const dept = deptSnap.data() as { name: string; code?: string; hodUid?: string; parentDepartmentId?: string; managedDepartments?: string[] };

    // An HOD may only delete a sub-department under their own department -
    // this is the "sub-HOD" management surface, not general department admin.
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, collegeId, session.uid);
      if (!dept.parentDepartmentId || !scope.ownDepartmentIds.includes(dept.parentDepartmentId)) {
        return NextResponse.json({ error: "You can only delete sub-departments under your own department" }, { status: 403 });
      }
    }

    // Refuse to delete a department that still has sub-departments - otherwise
    // a main department can be removed while its sub-department (and that
    // sub-department's own students/sections) are still intact, orphaning the
    // sub-department's `parentDepartmentId` pointer. Cleanup must go
    // bottom-up: delete the sub-departments first.
    const childDeptsSnap = await db
      .collection("colleges")
      .doc(collegeId)
      .collection("departments")
      .where("parentDepartmentId", "==", deptId)
      .limit(1)
      .get();
    if (!childDeptsSnap.empty) {
      return NextResponse.json(
        { error: "Cannot delete a department that still has sub-departments. Remove them first." },
        { status: 409 }
      );
    }

    // Refuse to delete a department that still has students, sections,
    // faculty, or supporting staff - deleting it would silently orphan their
    // `department` string references (a faculty/staff record just disappears
    // from every scoped listing, with no error, no reassignment, and no way
    // back short of manually fixing the record). A shared-first-year student
    // stays filed under their common department (preserved until promotion)
    // with secondaryDepartment naming this department instead, when THIS
    // department is their real destination branch - the department-only
    // check misses them entirely, which would let a branch with a live,
    // un-promoted cohort be deleted outright.
    const [studentsSnap, studentsSecondarySnap, sectionsSnap, facultySnap, supportingStaffSnap] = await Promise.all([
      db.collection("colleges").doc(collegeId).collection("students").where("department", "==", dept.name).limit(1).get(),
      db.collection("colleges").doc(collegeId).collection("students").where("secondaryDepartment", "==", dept.name).limit(1).get(),
      db.collection("colleges").doc(collegeId).collection("sections").where("department", "==", dept.name).limit(1).get(),
      db.collection("colleges").doc(collegeId).collection("facultyMembers").where("department", "==", dept.name).limit(1).get(),
      db.collection("colleges").doc(collegeId).collection("supportingStaff").where("department", "==", dept.name).limit(1).get(),
    ]);
    if (!studentsSnap.empty || !studentsSecondarySnap.empty || !sectionsSnap.empty || !facultySnap.empty || !supportingStaffSnap.empty) {
      return NextResponse.json(
        { error: "Cannot delete a department that still has students, sections, faculty, or supporting staff. Remove them first." },
        { status: 409 }
      );
    }

    // A sub-department that still manages real branches (Department.
    // managedDepartments) with their own active students/sections/faculty/
    // supporting staff can't be deleted either - those branches would become
    // unreachable by any HOD until re-grouped elsewhere. Remove them from
    // Managed Departments first.
    const managedBranches = dept.managedDepartments ?? [];
    if (managedBranches.length > 0) {
      const branchChecks = await Promise.all(
        managedBranches.map(async (branchName) => {
          const [branchSections, branchStudents, branchFaculty, branchSupportingStaff] = await Promise.all([
            db.collection("colleges").doc(collegeId).collection("sections").where("department", "==", branchName).limit(1).get(),
            db.collection("colleges").doc(collegeId).collection("students").where("secondaryDepartment", "==", branchName).limit(1).get(),
            db.collection("colleges").doc(collegeId).collection("facultyMembers").where("department", "==", branchName).limit(1).get(),
            db.collection("colleges").doc(collegeId).collection("supportingStaff").where("department", "==", branchName).limit(1).get(),
          ]);
          return !branchSections.empty || !branchStudents.empty || !branchFaculty.empty || !branchSupportingStaff.empty;
        })
      );
      if (branchChecks.some(Boolean)) {
        return NextResponse.json(
          { error: "Cannot delete: this department still manages branches with active students, sections, faculty, or supporting staff. Remove them from Managed Departments first." },
          { status: 409 }
        );
      }
    }

    const batch = db.batch();

    // The department's HOD seat goes with it (holder released, history kept) -
    // see retireDepartmentSeat. Any other department the holder heads stays
    // theirs.
    await retireDepartmentSeat(db, collegeId, deptId).catch((e) => console.error("[college/departments DELETE] seat retire failed:", e));

    // Strip this department's name from any OTHER department's
    // managedDepartments/secondaryDepartments arrays. Without this, a stale
    // reference survives the delete - and if a NEW, unrelated department is
    // later created reusing this exact name, it would be silently and
    // instantly "claimed" by whichever sub-department still lists it, purely
    // by name coincidence, with no confirmation step.
    const deleteNow = new Date();
    const allDeptsSnap = await db.collection("colleges").doc(collegeId).collection("departments").get();
    for (const d of allDeptsSnap.docs) {
      if (d.id === deptId) continue;
      const other = d.data() as {
        managedDepartments?: string[];
        secondaryDepartments?: string[];
        courseScopes?: Record<string, { assignedYears?: number[]; secondaryDepartments?: string[] }>;
      };
      const managed = other.managedDepartments ?? [];
      const secondary = other.secondaryDepartments ?? [];
      const newManaged = managed.filter((n) => n !== dept.name);
      const newSecondary = secondary.filter((n) => n !== dept.name);

      // Each course a department offers can override its own secondaryDepartments
      // (Department.courseScopes, resolveDepartmentCourseScope) - a snapshot taken
      // from the flat field above at the time that course was added/edited, not a
      // live reference to it. Stripping only the flat field above (as this used
      // to) leaves a deleted department's name alive in every course's own
      // override, still surfacing wherever a course-scoped consumer resolves
      // secondaryDepartments (e.g. Add Section's "Secondary Department" picker,
      // which reads course-scoped, not flat) - same cascade college/departments
      // PATCH already does when secondaryDepartments is edited directly.
      const courseScopePatch: Record<string, string[]> = {};
      for (const [catalogId, scope] of Object.entries(other.courseScopes ?? {})) {
        const scopeSecondary = scope.secondaryDepartments ?? [];
        const newScopeSecondary = scopeSecondary.filter((n) => n !== dept.name);
        if (newScopeSecondary.length !== scopeSecondary.length) {
          courseScopePatch[`courseScopes.${catalogId}.secondaryDepartments`] = newScopeSecondary;
        }
      }

      if (newManaged.length !== managed.length || newSecondary.length !== secondary.length || Object.keys(courseScopePatch).length > 0) {
        batch.update(d.ref, {
          ...(newManaged.length !== managed.length ? { managedDepartments: newManaged } : {}),
          ...(newSecondary.length !== secondary.length ? { secondaryDepartments: newSecondary } : {}),
          ...courseScopePatch,
          updatedAt: deleteNow,
        });
      }
    }

    // Same staleness, on Section docs: a section cross-lists to a branch via
    // its own `secondaryDepartments` (at most one entry - see
    // sections/route.ts POST's own comment), never cleaned up above since
    // that loop only walks `departments`. An already-enrolled section isn't
    // reachable here at all (the students/sections check above already
    // blocked deletion if this department still owns any), but a DIFFERENT
    // department's section that merely cross-lists to this now-deleted one
    // survives untouched otherwise - left advertising a branch that no
    // longer exists wherever that reference is read back (e.g. the section's
    // display label, or an HOD's "already cross-listed" chip).
    const staleSectionsSnap = await db.collection("colleges").doc(collegeId).collection("sections")
      .where("secondaryDepartments", "array-contains", dept.name)
      .get();
    for (const s of staleSectionsSnap.docs) {
      const secondaryDepartments = ((s.data() as { secondaryDepartments?: string[] }).secondaryDepartments ?? [])
        .filter((n) => n !== dept.name);
      batch.update(s.ref, { secondaryDepartments, updatedAt: deleteNow });
    }

    batch.delete(deptRef);
    // Free this department's name/code so a NEW department may reuse them (it gets
    // a new id and reattaches nothing).
    releaseDepartmentKeys(batch as unknown as { delete(ref: never): unknown }, db.collection("colleges").doc(collegeId).collection("departmentKeys"), { name: dept.name, code: dept.code });
    await batch.commit();

    // The deleted department may have been managing branches (its own
    // managedDepartments, already stripped from THIS doc by the delete
    // above) - resync the advisory neighbourLinks mirror for the whole
    // college so those branches' records stop pointing at a manager that no
    // longer exists. Best-effort, never blocks or undoes the delete.
    await syncNeighbourLinksForCollege(db, collegeId)
      .catch((e) => console.error("[college/departments DELETE] neighbourLinks resync failed:", e));

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/departments DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

type CascadeState = { status: "DONE" | "FAILED"; failedStep?: string; error?: string; keptSections?: string[] };

// The rename of the department itself has already committed, so a failure here is reported, not thrown.
async function renameSectionsForCode(db: FirebaseFirestore.Firestore, collegeId: string, departmentName: string, oldCode: string, newCode: string): Promise<CascadeState> {
  try {
    const result = await cascadeSectionCodeRename(db, collegeId, departmentName, oldCode, newCode);
    return { status: "DONE", ...(result.skipped.length ? { keptSections: result.skipped.map((x) => `${x.name}: ${x.reason}`) } : {}) };
  } catch (err) {
    return { status: "FAILED", failedStep: "section names", error: err instanceof Error ? err.message : String(err) };
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD");

    const body = (await readJsonBody(request)) as {
      deptId: string;
      hodUid?: string;
      hodName?: string;
      isActive?: boolean;
      name?: string;
      code?: string;
      assignedYears?: number[];
      hasSubDepartments?: boolean;
      // Only meaningful alongside hasSubDepartments - same tier as it
      // (Principal/VP/Super Admin only, deliberately NOT added to the
      // HOD-restricted allowlist below). See Department.
      // parentRunsOwnSections's own doc-comment (src/types/core.ts).
      parentRunsOwnSections?: boolean;
      secondaryDepartments?: string[];
      managedDepartments?: string[];
      // Clearing this (empty string or null) promotes a sub-department back
      // to a plain top-level department - e.g. converting one from the
      // hasSubDepartments/parentDepartmentId model to the flat
      // managedDepartments model, so it can have its own independent HOD and
      // "Years Taught" for the years its former parent doesn't manage it for.
      // Principal/VP/Super Admin only - structural, same tier as
      // hasSubDepartments below. Re-parenting (a non-empty value) is
      // deliberately not supported here; only promotion.
      parentDepartmentId?: string | null;
      commonYearStart?: string;
      commonYearEnd?: string;
      // "Freshman's Department" - see Department.isFreshman's doc-comment
      // (src/types/core.ts). Principal/VP/SUPER_ADMIN only; an HOD's restricted
      // allowlist below drops it (it keeps only secondaryDepartments and
      // managedDepartments). Sent as an explicit boolean by the Edit Department
      // form, which hydrates the checkbox from the department's CURRENT
      // effective value - so a legacy department nobody ever ticked still saves
      // back exactly what it was already doing.
      isFreshman?: boolean;
      // Per-course override of assignedYears - see Department.courseScopes.
      // Principal/VP/Super Admin only: deliberately NOT added to the
      // HOD-restricted allowlist below, same tier as assignedYears/
      // hasSubDepartments. secondaryDepartments is NOT settable per course -
      // it always follows the department's own flat field below, so it's
      // never accepted here even if a client sends one.
      courseScope?:
        | { catalogId: string; assignedYears: number[] }
        | { catalogId: string; clear: true };
      // Sub-departments only: remove (or restore) one of the parent's courses
      // from THIS child's list, without touching the parent's Course doc -
      // which every sibling shares. See Department.excludedCourseCatalogIds.
      courseExclusion?: { catalogId: string; excluded: boolean };
      // Retries a previously-failed rename cascade (see renameCascade.ts and
      // cascadeStatus below) without requiring another actual rename - this
      // route has no cron/background-job infrastructure to retry it
      // automatically, so a stuck "FAILED" cascade needs an explicit,
      // deliberate re-run. Every other field on the body is ignored when this
      // is set. Idempotent, same as the cascade itself - safe to call even if
      // the previous attempt actually finished (a no-op in that case).
      resyncNameCascade?: boolean;
      // Explicit acknowledgement that this department already has real
      // Section docs directly under it (see the existing-sections warning
      // below) - set by the Edit Department page after the Principal accepts
      // the confirmation dialog it shows when the first attempt comes back
      // with HAS_EXISTING_SECTIONS. Ignored unless parentRunsOwnSections is
      // actually being turned to false in this same request.
      confirmExistingSections?: boolean;
    };

    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- destructured only to exclude it from rawUpdates/updates below
    const { deptId, resyncNameCascade: _resyncNameCascade, hodUid: requestedHodUid, hodName: _hodName, ...rawUpdates } = body;
    if (!deptId) {
      return NextResponse.json({ error: "deptId required" }, { status: 400 });
    }

    const db = getAdminDb();
    const deptRef = db.collection("colleges").doc(session.collegeId).collection("departments").doc(deptId);

    if (body.resyncNameCascade) {
      if (session.role === "HOD") {
        return NextResponse.json({ error: "Only Principal/VP/Super Admin can retry a department rename sync" }, { status: 403 });
      }
      const snap = await deptRef.get();
      if (!snap.exists) return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
      const data = snap.data() as { name?: string; code?: string; cascadeOldName?: string; cascadeOldCode?: string };
      const renameName = !!data.cascadeOldName && !!data.name && data.cascadeOldName !== data.name;
      const renameCode = !!data.cascadeOldCode && !!data.code && data.cascadeOldCode !== data.code;
      if (!data.name || (!renameName && !renameCode)) {
        return NextResponse.json({ ok: true, cascade: { status: "DONE" as const } });
      }
      let cascade: CascadeState = { status: "DONE" };
      if (renameName) {
        const result = await cascadeDepartmentRename(db, session.collegeId, data.cascadeOldName!, data.name, deptId);
        if (result.failedStep) cascade = { status: "FAILED", failedStep: result.failedStep, error: result.error };
      }
      if (renameCode && cascade.status === "DONE") {
        cascade = await renameSectionsForCode(db, session.collegeId, data.name, data.cascadeOldCode!, data.code!);
      }
      await deptRef.update({
        cascadeStatus: cascade.status,
        ...(cascade.status === "FAILED" ? { cascadeError: `${cascade.failedStep}: ${cascade.error}` } : { cascadeError: FieldValue.delete(), cascadeOldCode: FieldValue.delete() }),
        cascadeUpdatedAt: new Date(),
      });
      return NextResponse.json({ ok: true, cascade });
    }

    // A (main) HOD may only manage their own sub-departments here - the
    // "sub-HOD" management surface, not general department admin - and only
    // a safe subset of fields: reassigning the Sub-HOD and cross-listing.
    // Renaming, deactivating, or nesting further sub-departments stays
    // Principal/VP-only.
    let updates = rawUpdates;
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const targetSnap = await deptRef.get();
      const targetDept = targetSnap.data() as { parentDepartmentId?: string; name?: string; code?: string } | undefined;
      if (!targetDept?.parentDepartmentId || !scope.ownDepartmentIds.includes(targetDept.parentDepartmentId)) {
        return NextResponse.json({ error: "You can only manage your own sub-departments" }, { status: 403 });
      }
      // A Department Office head's session reads "HOD" everywhere, which is
      // what gives them equal authority over everything operational. Who HOLDS
      // authority is the exception: appointing or removing a Sub-HOD stays with
      // the actual HOD, otherwise an appointee could dismantle the leadership
      // of the department they were appointed into.
      if (isDepartmentOffice(session) && requestedHodUid !== undefined) {
        return NextResponse.json(
          { error: "Only the Head of Department can assign or remove a Sub-HOD" },
          { status: 403 }
        );
      }
      const restricted: typeof rawUpdates = {};
      // An HOD may rename their OWN sub-department (name only - the short code, deactivation and nesting stay
      // Principal/VP-only). Same appointee fence as the Sub-HOD above: a Department Office head can't. The rename
      // itself runs the normal path below (uniqueness check, lock docs, cascade into every stored copy).
      if (typeof rawUpdates.name === "string" && rawUpdates.name.trim() !== "" && canonicalDepartmentName(rawUpdates.name) !== targetDept?.name) {
        if (isDepartmentOffice(session)) {
          return NextResponse.json({ error: "Only the Head of Department can rename a sub-department" }, { status: 403 });
        }
        restricted.name = rawUpdates.name;
      }
      // ...and its short code (same rules: own sub-department, never a Department Office head). The uniqueness lock
      // is swapped atomically with the write below, and sections named after the old code are renamed after it.
      if (typeof rawUpdates.code === "string" && canonicalDepartmentCode(rawUpdates.code) !== targetDept?.code) {
        if (isDepartmentOffice(session)) {
          return NextResponse.json({ error: "Only the Head of Department can change a sub-department's short code" }, { status: 403 });
        }
        const nextCode = canonicalDepartmentCode(rawUpdates.code);
        if (!nextCode || nextCode.length > 10) {
          return NextResponse.json({ error: "Short code must be 1-10 characters" }, { status: 400 });
        }
        restricted.code = rawUpdates.code;
      }
      if ("secondaryDepartments" in rawUpdates) restricted.secondaryDepartments = rawUpdates.secondaryDepartments;
      if ("managedDepartments" in rawUpdates) restricted.managedDepartments = rawUpdates.managedDepartments;
      updates = restricted;
    }

    // Appointing / removing a department's HOD goes through its HOD SEAT (see
    // types/roleSeats.ts) - hodUid here is only the shortcut the Sub-Departments
    // and faculty pages use for it: a person to sit in the seat, or "" to
    // vacate it. Principal / VP / College Admin for any department; an HOD only
    // for their own sub-departments (checked above).
    if (requestedHodUid !== undefined) {
      const deptForSeat = await deptRef.get();
      if (!deptForSeat.exists) return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 404 });
      if (session.role !== "HOD" && !canAssignSeat(session)) {
        return NextResponse.json({ error: "You can't assign this seat" }, { status: 403 });
      }
      const seatName = (deptForSeat.data() as { name?: string }).name ?? "";
      const actorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      const actor = { uid: session.uid, name: (actorSnap.data() as { name?: string } | undefined)?.name ?? session.email ?? "Unknown" };
      try {
        await ensureHodSeatForDepartment(db, session.collegeId, { id: deptId, name: seatName });
        const seatSnap = await seatsCol(db, session.collegeId).where("role", "==", "HOD").where("departmentId", "==", deptId).limit(1).get();
        const seatDoc = seatSnap.docs[0];
        if (seatDoc) {
          const currentHolder = (seatDoc.data() as { holderUid?: string | null }).holderUid ?? null;
          const nextHolder = requestedHodUid || null;
          if (currentHolder !== nextHolder) {
            await assignSeat(db, session.collegeId, seatDoc.id, { uid: nextHolder }, actor);
            if (currentHolder) forgetHeldRoles(session.collegeId, currentHolder);
            if (nextHolder) forgetHeldRoles(session.collegeId, nextHolder);
          }
        }
      } catch (e) {
        if (e instanceof SeatError) {
          return NextResponse.json(
            { error: e.message === "OUTGOING_ACTION_REQUIRED" ? "This is an old role account - use Role Assignments to change it" : e.message },
            { status: e.status }
          );
        }
        throw e;
      }
    }

    // parentRunsOwnSections is only meaningful alongside hasSubDepartments
    // (see its own doc-comment, src/types/core.ts) - POST already gates
    // writing it on hasSubDepartments being true in the same request; PATCH
    // previously had no such gate at all, letting it be set on a department
    // that isn't (or isn't becoming) a sub-department container. Also clears
    // the stored value outright when hasSubDepartments is explicitly turned
    // off here, rather than leaving it to linger and silently resurface with
    // stale meaning if sub-departments are re-enabled later with no
    // re-confirmation.
    const clearParentRunsOwnSections: Record<string, unknown> = {};
    if (updates.parentRunsOwnSections !== undefined || updates.hasSubDepartments === false) {
      const curSnap = await deptRef.get();
      const curData = curSnap.data() as { hasSubDepartments?: boolean; name?: string } | undefined;
      let finalHasSubDepartments = updates.hasSubDepartments;
      if (finalHasSubDepartments === undefined) finalHasSubDepartments = curData?.hasSubDepartments;

      if (finalHasSubDepartments !== true) {
        delete updates.parentRunsOwnSections;
      }
      if (updates.hasSubDepartments === false) {
        clearParentRunsOwnSections.parentRunsOwnSections = FieldValue.delete();
      }

      // Turning this OFF (an explicit false, not undefined/absent) doesn't
      // touch any Section already filed directly under this department - see
      // sections/route.ts POST's own guard, added alongside this flag, which
      // only stops NEW ones from landing here. Still surfaced as a deliberate
      // confirmation rather than a silent toggle, since it's easy not to
      // realize this department already has real sections/students sitting
      // here when flipping the checkbox. Skipped once the caller has already
      // confirmed (confirmExistingSections) - the Edit Department page
      // re-submits with that set after the Principal accepts the warning.
      if (updates.parentRunsOwnSections === false && !body.confirmExistingSections && curData?.name) {
        const sectionsColl = db.collection("colleges").doc(session.collegeId).collection("sections");
        const ownSectionsSnap = await sectionsColl.where("department", "==", curData.name).limit(1).get();
        if (!ownSectionsSnap.empty) {
          const countSnap = await sectionsColl.where("department", "==", curData.name).count().get();
          const existingSectionCount = countSnap.data().count;
          return NextResponse.json(
            {
              error: `"${curData.name}" already has ${existingSectionCount} section${existingSectionCount === 1 ? "" : "s"} directly under it. Turning this off will stop new sections from being created here, but won't move or remove the existing one${existingSectionCount === 1 ? "" : "s"}.`,
              code: "HAS_EXISTING_SECTIONS",
              existingSectionCount,
            },
            { status: 409 }
          );
        }
      }
    }

    // Renaming (or re-coding) a department must not collide with another one -
    // the scope model joins departments on their name, and codes seed batch
    // IDs/reports, so both stay unique per college (same rule as create). Only
    // runs when name/code is actually part of this update (HOD edits can't
    // touch either - they're stripped above).
    //
    // A real name change (not just the field being resent unchanged) is
    // recorded here - oldName/newName exactly as they'll actually be written
    // below (newName deliberately NOT re-trimmed here beyond what `updates`
    // already holds, so the cascade below writes the identical string that
    // lands in this department doc's own `name` field) - and used after the
    // write commits to cascade the rename into every collection that stores a
    // copy of the department name (see renameCascade.ts).
    let departmentRename: { oldName: string; newName: string } | null = null;
    let keyChange: { next: { name?: string; code?: string }; prev: { name?: string; code?: string } } | null = null;
    if (updates.name !== undefined || updates.code !== undefined) {
      // Store the canonical forms (whitespace collapsed / code uppercased, no
      // spaces) so the stored value is exactly what the uniqueness key hashes.
      if (updates.name !== undefined) updates.name = canonicalDepartmentName(updates.name);
      if (updates.code !== undefined) updates.code = canonicalDepartmentCode(updates.code);
      if ((updates.name !== undefined && !updates.name) || (updates.code !== undefined && !updates.code)) {
        return NextResponse.json({ error: "Name and code cannot be blank" }, { status: 400 });
      }
      const [allSnap, currentSnap] = await Promise.all([
        db.collection("colleges").doc(session.collegeId).collection("departments").get(),
        deptRef.get(),
      ]);
      const cur = currentSnap.data() as { name?: string; code?: string } | undefined;
      // Own value / case-only change is fine (self excluded); another
      // department's name/code - any case/spacing - is a 409. The race-free
      // check is the lock-doc claim in the write transaction below.
      const renameConflict = findDepartmentConflict(
        allSnap.docs.map((d) => ({ id: d.id, ...(d.data() as { name?: string; code?: string }) })),
        { name: updates.name, code: updates.code },
        deptId
      );
      if (renameConflict) return NextResponse.json({ error: renameConflict.message }, { status: 409 });
      keyChange = {
        next: { ...(updates.name !== undefined ? { name: updates.name } : {}), ...(updates.code !== undefined ? { code: updates.code } : {}) },
        prev: { name: cur?.name, code: cur?.code },
      };
      if (updates.name !== undefined && cur?.name && cur.name !== updates.name) {
        departmentRename = { oldName: cur.name, newName: updates.name };
      }
    }

    // Per-course override of assignedYears/secondaryDepartments - see
    // Department.courseScopes. `courseScope` is popped off `updates` (rather
    // than left as a literal field) and resolved into `courseScopes.<id>`
    // dot-path keys on `courseScopePatch`, merged in at write time below -
    // declared up front so both the flat secondaryDepartments cascade
    // (immediately below) and the courseScope branch (further down) can add
    // to it.
    const { courseScope, courseExclusion, ...updatesWithoutCourseScope } = updates;
    updates = updatesWithoutCourseScope;
    const courseScopePatch: Record<string, unknown> = {};

    if (updates.secondaryDepartments !== undefined) {
      const names = Array.from(new Set(updates.secondaryDepartments.map((s) => s.trim()).filter(Boolean)));
      const currentSnap = await deptRef.get();
      const currentData = currentSnap.data() as
        | { name?: string; parentDepartmentId?: string; courseScopes?: Record<string, { assignedYears: number[]; secondaryDepartments: string[] }> }
        | undefined;
      if (names.length > 0) {
        const currentName = updates.name?.trim() ?? currentData?.name ?? "";
        const deptsSnap = await db.collection("colleges").doc(session.collegeId).collection("departments").get();
        const byName = new Map(deptsSnap.docs.map((d) => [(d.data() as { name?: string }).name ?? "", d.data() as { parentDepartmentId?: string }]));
        const secError = validateSecondaryDepartmentNames(names, currentName, byName);
        if (secError) return NextResponse.json({ error: secError }, { status: 400 });
      }
      updates.secondaryDepartments = names;

      // Cascade into every course this department already offers - Secondary
      // Departments is no longer re-picked per course (see courses/new and
      // the Edit Academic Structure dialog), so editing it here is the only
      // place it changes, and it must reach already-created courses without
      // requiring each one to be reopened. Each course's own assignedYears is
      // untouched.
      for (const catalogId of Object.keys(currentData?.courseScopes ?? {})) {
        courseScopePatch[`courseScopes.${catalogId}.secondaryDepartments`] = names;
      }
    }

    if (courseScope) {
      const coursesColl = db.collection("colleges").doc(session.collegeId).collection("courses");
      let courseSnap = await coursesColl
        .where("departmentId", "==", deptId)
        .where("catalogId", "==", courseScope.catalogId)
        .limit(1)
        .get();
      // A sub-department that hasn't customised this course owns no Course doc
      // for it - it runs the parent's (see subDepartmentCourses.ts). Its own
      // Years Taught is still its own to set, and resolveDepartmentCourseScope
      // already prefers a child's entry over the parent's, so fall back to the
      // parent's doc for the duration check rather than refusing the edit.
      if (courseSnap.empty) {
        const parentId = ((await deptRef.get()).data() as { parentDepartmentId?: string } | undefined)?.parentDepartmentId;
        if (parentId) {
          courseSnap = await coursesColl
            .where("departmentId", "==", parentId)
            .where("catalogId", "==", courseScope.catalogId)
            .limit(1)
            .get();
        }
      }
      if (courseSnap.empty) {
        return NextResponse.json({ error: "This department does not offer that course yet" }, { status: 400 });
      }

      if ("clear" in courseScope && courseScope.clear) {
        // Clearing the per-course override falls back to the flat Years Taught - refuse when that leaves the
        // department with none (an empty scope must never become "all years"), or strands data.
        const clearRefusal = await checkYearsEdit(db, session.collegeId, deptId, (d) => {
          const { [courseScope.catalogId]: _dropped, ...rest } = d.courseScopes ?? {};
          void _dropped;
          return { ...d, courseScopes: rest };
        });
        if (clearRefusal) return NextResponse.json({ ...clearRefusal.body }, { status: clearRefusal.status });
        // Same overlapping-path guard as below - dropping the whole entry
        // conflicts with a sibling dot-path write the cascade above may have
        // already queued for this exact catalogId.
        delete courseScopePatch[`courseScopes.${courseScope.catalogId}.secondaryDepartments`];
        courseScopePatch[`courseScopes.${courseScope.catalogId}`] = FieldValue.delete();
      } else if ("assignedYears" in courseScope) {
        const durationYears = (courseSnap.docs[0].data() as { durationYears?: number }).durationYears ?? 0;
        if (!Array.isArray(courseScope.assignedYears)) {
          return NextResponse.json({ error: "assignedYears must be a list of years" }, { status: 400 });
        }
        const years = Array.from(new Set(courseScope.assignedYears.map(Number).filter((y) => Number.isFinite(y))));
        // An empty list is not a way to say "all years" (lib/college/taughtYears.ts) - pick the years, or clear.
        if (years.length === 0) {
          return NextResponse.json({ error: "Select at least one year this department teaches this course" }, { status: 400 });
        }
        if (years.some((y) => !Number.isInteger(y) || y < 1)) {
          return NextResponse.json({ error: "Years must be whole numbers starting from 1" }, { status: 400 });
        }
        const tooLong = years.filter((y) => y > durationYears);
        if (tooLong.length > 0) {
          return NextResponse.json(
            { error: `Year(s) ${tooLong.join(", ")} are beyond this course's ${durationYears}-year duration` },
            { status: 400 }
          );
        }
        // Refuse to remove a year that sections / students / assignments / slots / subject assignments /
        // timings / exam configurations are still filed under (and never leave a department with none).
        const yearsRefusal = await checkYearsEdit(db, session.collegeId, deptId, (d) => ({
          ...d,
          courseScopes: { ...(d.courseScopes ?? {}), [courseScope.catalogId]: { assignedYears: years, secondaryDepartments: d.courseScopes?.[courseScope.catalogId]?.secondaryDepartments ?? d.secondaryDepartments ?? [] } },
        }));
        if (yearsRefusal) return NextResponse.json({ ...yearsRefusal.body }, { status: yearsRefusal.status });

        // Opens whichever of these years the college hasn't already opened -
        // Years Taught no longer requires pre-opening them one at a time via
        // the old "+ Add Year" button before a longer course's later years
        // become assignable.
        await ensureAssignedYearsOpen(db, session.collegeId, years);

        // Secondary Departments always follows this department's own flat
        // field, never a per-course value - use the one just set earlier in
        // this same request if the flat edit came in alongside this Years
        // Taught edit, otherwise read what's already stored. Already
        // validated whenever it was set, so it's trusted as-is here.
        const names = updates.secondaryDepartments
          ?? ((await deptRef.get()).data() as { secondaryDepartments?: string[] } | undefined)?.secondaryDepartments
          ?? [];

        // The flat-edit cascade above may have already queued a sibling dot-path
        // write for this exact catalogId (`courseScopes.<id>.secondaryDepartments`) -
        // this branch is about to replace the whole `courseScopes.<id>` object
        // (which already carries the correct, up-to-date names), so drop it to
        // avoid Firestore rejecting two updates on overlapping paths.
        delete courseScopePatch[`courseScopes.${courseScope.catalogId}.secondaryDepartments`];
        courseScopePatch[`courseScopes.${courseScope.catalogId}`] = { assignedYears: years, secondaryDepartments: names };
      }
    }

    // Remove (or restore) one of the parent's courses on THIS sub-department
    // only. The parent's Course doc is never touched - every sibling shares
    // it, so deleting it to express "AIDS doesn't run the M.Tech" would take
    // it away from AIML too.
    if (courseExclusion) {
      const deptSnap = await deptRef.get();
      const deptData = deptSnap.data() as { name?: string; parentDepartmentId?: string } | undefined;
      if (!deptData?.parentDepartmentId) {
        return NextResponse.json(
          { error: "Only a sub-department can remove an inherited course. Delete the course itself instead." },
          { status: 400 }
        );
      }

      if (courseExclusion.excluded) {
        // Refuse while the child still has sections on that course - the same
        // protection DELETE /api/college/courses/[id] gives, for the same
        // reason: the sections would be left pointing at a course their own
        // department no longer lists, invisible in every picker that reads it.
        const coursesColl = db.collection("colleges").doc(session.collegeId).collection("courses");
        const inheritedSnap = await coursesColl
          .where("departmentId", "==", deptData.parentDepartmentId)
          .where("catalogId", "==", courseExclusion.catalogId)
          .get();
        const courseIds = inheritedSnap.docs.map((d) => d.id);
        if (courseIds.length > 0 && deptData.name) {
          const sectionsSnap = await db.collection("colleges").doc(session.collegeId).collection("sections")
            .where("department", "==", deptData.name)
            .where("courseId", "in", courseIds.slice(0, 30))
            .limit(1)
            .get();
          if (!sectionsSnap.empty) {
            return NextResponse.json(
              { error: "Cannot remove a course this sub-department still has sections for. Remove its sections first." },
              { status: 409 }
            );
          }
        }
      }

      courseScopePatch.excludedCourseCatalogIds = courseExclusion.excluded
        ? FieldValue.arrayUnion(courseExclusion.catalogId)
        : FieldValue.arrayRemove(courseExclusion.catalogId);
    }

    if (updates.managedDepartments !== undefined) {
      const names = Array.from(new Set(updates.managedDepartments.map((s) => s.trim()).filter(Boolean)));
      if (names.length > 0) {
        const currentSnap = await deptRef.get();
        const currentData = currentSnap.data() as { name?: string; parentDepartmentId?: string } | undefined;
        const currentName = updates.name?.trim() ?? currentData?.name ?? "";
        if (names.includes(currentName)) {
          return NextResponse.json({ error: "Managed department must be different from this department" }, { status: 400 });
        }
        const deptsSnap = await db.collection("colleges").doc(session.collegeId).collection("departments").get();
        const byName = new Map(deptsSnap.docs.map((d) => [(d.data() as { name?: string }).name ?? "", d.data() as { parentDepartmentId?: string }]));
        for (const mName of names) {
          const mDept = byName.get(mName);
          if (!mDept) {
            return NextResponse.json({ error: `Managed department "${mName}" not found` }, { status: 400 });
          }
        }
        // A branch may be grouped under only ONE sub-department. This department's
        // own existing claims don't conflict with itself, so re-saving an
        // unchanged list stays a no-op. Re-checked in the transaction below.
        const conflicts = findBranchClaimConflicts(
          deptsSnap.docs.map((d) => ({ ...(d.data() as DepartmentClaimRow), id: d.id })),
          names,
          deptId
        );
        if (conflicts.length > 0) {
          return NextResponse.json({ error: branchClaimConflictMessage(conflicts) }, { status: 409 });
        }
      }
      updates.managedDepartments = names;
    }

    if (updates.assignedYears) {
      const yearsError = await validateAssignedYears(db, session.collegeId, updates.assignedYears);
      if (yearsError) return NextResponse.json({ error: yearsError }, { status: 400 });
    }
    // The legacy flat Years Taught gets the same protection as the per-course one.
    if (updates.assignedYears !== undefined) {
      const flatYears = updates.assignedYears;
      const flatRefusal = await checkYearsEdit(db, session.collegeId, deptId, (d) => ({ ...d, assignedYears: flatYears }));
      if (flatRefusal) return NextResponse.json({ ...flatRefusal.body }, { status: flatRefusal.status });
    }

    // Promote a sub-department back to top-level (see the field's own doc
    // above) - the only supported change here is clearing it entirely.
    let clearParentDepartmentId = false;
    if ("parentDepartmentId" in updates) {
      if (updates.parentDepartmentId) {
        return NextResponse.json(
          { error: "Re-parenting a department isn't supported - only clearing parentDepartmentId to promote it to top-level" },
          { status: 400 }
        );
      }
      clearParentDepartmentId = true;
      delete updates.parentDepartmentId;
    }

    for (const label of ["commonYearStart", "commonYearEnd"] as const) {
      const value = updates[label];
      if (value !== undefined && value !== "" && !DATE_RE.test(value)) {
        return NextResponse.json({ error: `${label} must be a yyyy-mm-dd date` }, { status: 400 });
      }
    }
    if (updates.commonYearStart && updates.commonYearEnd && updates.commonYearEnd < updates.commonYearStart) {
      return NextResponse.json({ error: "First-year period end must be on or after its start" }, { status: 400 });
    }
    // updates is rawUpdates verbatim for a non-HOD, so isFreshman is not narrowed
    // by any schema on its way to the write - reject a non-boolean explicitly
    // rather than persisting whatever a hand-rolled request happened to send.
    if (updates.isFreshman !== undefined && typeof updates.isFreshman !== "boolean") {
      return NextResponse.json({ error: "isFreshman must be a boolean" }, { status: 400 });
    }

    // Any field findBranchManager()/resolveNeighbourLinks() reads for SOME
    // department in the college - a change here can shift who manages whom,
    // so the advisory Department.neighbourLinks mirror (src/lib/departments/
    // neighbourLinks.ts) needs resyncing after the real write below commits.
    // Advisory/display only - this never gates or changes the write itself.
    const neighbourLinksMightHaveChanged =
      updates.managedDepartments !== undefined ||
      updates.secondaryDepartments !== undefined ||
      updates.name !== undefined ||
      updates.assignedYears !== undefined ||
      Boolean(courseScope) ||
      clearParentDepartmentId;

    const now = new Date();

    const fullUpdate = {
      ...updates,
      ...courseScopePatch,
      ...clearParentRunsOwnSections,
      ...(clearParentDepartmentId ? { parentDepartmentId: FieldValue.delete() } : {}),
      updatedAt: now,
    };
    const claimedBranches = updates.managedDepartments !== undefined && updates.managedDepartments.length > 0 ? updates.managedDepartments : null;
    if (claimedBranches || keyChange) {
      // Transactional path: re-checks branch claims (two Sub-HOD edits landing
      // together must not both claim the same branch) and/or swaps the
      // name/code lock docs atomically with the department update.
      const deptsColl = db.collection("colleges").doc(session.collegeId).collection("departments");
      const keysColl = db.collection("colleges").doc(session.collegeId).collection("departmentKeys");
      await db.runTransaction(async (tx) => {
        const fresh = await tx.get(deptsColl);
        if (claimedBranches) {
          const conflicts = findBranchClaimConflicts(
            fresh.docs.map((d) => ({ ...(d.data() as DepartmentClaimRow), id: d.id })),
            claimedBranches,
            deptId
          );
          if (conflicts.length > 0) throw new Error(`BRANCH_CLAIMED:${branchClaimConflictMessage(conflicts)}`);
        }
        if (keyChange) {
          const txConflict = findDepartmentConflict(
            fresh.docs.map((d) => ({ id: d.id, ...(d.data() as { name?: string; code?: string }) })),
            keyChange.next,
            deptId
          );
          if (txConflict) throw new Error(`DEPARTMENT_KEY_TAKEN:${txConflict.field}:${txConflict.message}`);
          await claimDepartmentKeys(tx, keysColl, deptsColl, deptId, keyChange.next, keyChange.prev);
        }
        tx.update(deptRef, fullUpdate);
      });
    } else {
      await deptRef.update(fullUpdate);
    }

    // The rename itself has committed - every other collection holding a copy
    // of the old name (facultyMembers, sections, subjects, students,
    // teachingAssignments, other departments' cross-lists, etc.) is cascaded
    // now, synchronously, so nothing is left pointing at the old string (see
    // renameCascade.ts's own doc-comment for why this runs inline rather than
    // as a background job). Every write there is idempotent, so a failure
    // partway through is safe to retry - re-PATCHing this same rename (name
    // unchanged from what it already is) re-runs the cascade from scratch;
    // already-fixed docs simply no longer match the old-name query and are
    // skipped for free. The rename response itself still succeeds even if the
    // cascade hits a problem - the department doc's own name is correct
    // either way - but cascadeStatus tells the caller whether every connected
    // record is confirmed in sync yet.
    let cascade: CascadeState | undefined;
    if (departmentRename) {
      await renameDepartmentSeat(db, session.collegeId, deptId, departmentRename.newName)
        .catch((e) => console.error("[college/departments PATCH] seat rename failed:", e));
      const result = await cascadeDepartmentRename(db, session.collegeId, departmentRename.oldName, departmentRename.newName, deptId);
      cascade = result.failedStep
        ? { status: "FAILED", failedStep: result.failedStep, error: result.error }
        : { status: "DONE" };
    }
    // A new short code renames the sections named after the old one (after the name cascade, so they are found
    // under the department's current name).
    const oldCode = keyChange?.prev.code;
    const newCode = keyChange?.next.code;
    const codeChanged = !!oldCode && !!newCode && oldCode !== newCode;
    if (codeChanged && cascade?.status !== "FAILED") {
      const name = departmentRename?.newName ?? ((await deptRef.get()).data() as { name?: string }).name ?? "";
      cascade = await renameSectionsForCode(db, session.collegeId, name, oldCode, newCode);
    }
    if (cascade) {
      const failed = cascade.status === "FAILED";
      await deptRef.update({
        cascadeStatus: cascade.status,
        ...(departmentRename ? { cascadeOldName: departmentRename.oldName } : {}),
        // Kept only while the section rename still has to be retried.
        ...(codeChanged ? { cascadeOldCode: failed ? oldCode : FieldValue.delete() } : {}),
        ...(failed ? { cascadeError: `${cascade.failedStep}: ${cascade.error}` } : { cascadeError: FieldValue.delete() }),
        cascadeUpdatedAt: new Date(),
      }).catch((err) => console.error("[college/departments PATCH] failed to record cascade status:", err));
      if (failed) {
        console.error(`[college/departments PATCH] rename cascade for ${deptId} stopped at ${cascade.failedStep}: ${cascade.error}`);
      }
    }

    if (neighbourLinksMightHaveChanged) {
      await syncNeighbourLinksForCollege(db, session.collegeId)
        .catch((e) => console.error("[college/departments PATCH] neighbourLinks resync failed:", e));
    }

    const roleWarning = await departmentRoleWarning(db, session.collegeId, deptId).catch(() => undefined);
    return NextResponse.json({ ok: true, ...(cascade ? { cascade } : {}), ...(roleWarning ? { warning: roleWarning } : {}) });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (err instanceof Error && err.message.startsWith("BRANCH_CLAIMED:")) {
      return NextResponse.json({ error: err.message.slice("BRANCH_CLAIMED:".length) }, { status: 409 });
    }
    const keyConflict = departmentKeyConflictMessage(err);
    if (keyConflict) return NextResponse.json({ error: keyConflict }, { status: 409 });
    console.error("[college/departments PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
