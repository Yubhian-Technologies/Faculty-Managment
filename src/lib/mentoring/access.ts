import type { Firestore } from "firebase-admin/firestore";
import { facultyManageableDepartmentNames, getHodDepartmentScope, type HodDepartmentScope } from "@/lib/departments/scope";
import { canHodEditDepartmentYear, canHodExclusivelyOwnDepartmentYear, type DepartmentYearRow } from "@/lib/departments/managedBranches";
import { cachedCollectionDocs } from "@/lib/firestore/sharedReads";
import type { StudentRecord } from "@/types";

// Who may manage / read a student's mentoring data - server only.
//
//  - The HOD of the student's department (same "in my department" test the
//    students routes use: canHodEditDepartmentYear, so a shared first year is
//    judged by whoever manages that year).
//  - The student's own mentor (StudentRecord.mentorUid == the caller's uid).
// Nobody else: Principal / VP / Office are deliberately not part of mentoring.

export interface HodStudentScope {
  scope: HodDepartmentScope;
  /** True when this HOD manages the student (their department, that year). */
  canManage: (student: Pick<StudentRecord, "department" | "year" | "courseId">) => Promise<boolean>;
  /**
   * Stricter than canManage, for ASSIGNING mentors: a year that another department runs (the shared
   * first year under Basic Science, say) is theirs alone to assign - the students' own permanent HOD
   * can still view them (canManage) but is not offered them to assign.
   */
  canAssign: (student: Pick<StudentRecord, "department" | "year" | "courseId">) => Promise<boolean>;
  /**
   * May this HOD LOOK at a section's students: what canManage allows, plus a section cross-listed to
   * one of their departments (a shared first-year section that feeds their branch) - the same
   * read-only reach the Sections page gives them.
   */
  canViewSection: (section: Pick<StudentRecord, "department" | "year" | "courseId"> & { secondaryDepartments?: string[] }) => Promise<boolean>;
}

/** The HOD's department scope plus a per-student "is this one mine" check (course lookups cached per call). */
export async function loadHodStudentScope(db: Firestore, collegeId: string, hodUid: string): Promise<HodStudentScope> {
  const scope = await getHodDepartmentScope(db, collegeId, hodUid);
  let departments: DepartmentYearRow[] | null = null;
  // departments / courses change rarely and are read by every mentoring call: the shared 20 s cache
  // (sharedReads) serves them instead of a fresh read per request.
  let catalogByCourse: Map<string, string | undefined> | null = null;

  async function judge(
    student: Pick<StudentRecord, "department" | "year" | "courseId">,
    test: typeof canHodEditDepartmentYear
  ): Promise<boolean> {
    if (scope.ownDepartmentNames.length === 0) return false;
    if (!departments) {
      const docs = await cachedCollectionDocs(db, collegeId, "departments");
      departments = docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as DepartmentYearRow[];
    }
    let catalogId: string | undefined;
    if (student.courseId) {
      if (!catalogByCourse) {
        const courseDocs = await cachedCollectionDocs(db, collegeId, "courses");
        catalogByCourse = new Map(courseDocs.map((c) => [c.id, (c.data() as { catalogId?: string }).catalogId] as const));
      }
      catalogId = catalogByCourse.get(student.courseId);
    }
    return test(scope, departments, student.department, student.year, catalogId);
  }

  return {
    scope,
    canManage: (student) => judge(student, canHodEditDepartmentYear),
    canAssign: (student) => judge(student, canHodExclusivelyOwnDepartmentYear),
    canViewSection: async (section) =>
      (section.secondaryDepartments ?? []).some((n) => scope.ownDepartmentNames.includes(n) || scope.childDepartmentNames.includes(n)) ||
      judge(section, canHodEditDepartmentYear),
  };
}

/**
 * Department names whose faculty may act as counsellors under `scope`:
 * the HOD's own + child sub-departments (`facultyManageableDepartmentNames`),
 * plus any parent department (`scope.parentDepartmentIds` / `parentDepartmentId`)
 * so a sub-department (e.g. CSBS under IT) can assign parent-department faculty too.
 */
export async function mentorDepartmentNames(
  db: Firestore,
  collegeId: string,
  scope: HodDepartmentScope
): Promise<string[]> {
  const names = new Set(facultyManageableDepartmentNames(scope));
  const parentIds = new Set((scope.parentDepartmentIds ?? []).filter(Boolean));
  if (parentIds.size > 0 || scope.ownDepartmentNames.length > 0) {
    const docs = await cachedCollectionDocs(db, collegeId, "departments");
    const byId = new Map<string, { name?: string; parentDepartmentId?: string }>();
    for (const d of docs) {
      const data = d.data() as { name?: string; parentDepartmentId?: string };
      byId.set(d.id, data);
      const docName = (data.name ?? "").trim();
      if (docName && scope.ownDepartmentNames.includes(docName) && data.parentDepartmentId) {
        parentIds.add(data.parentDepartmentId);
      }
    }
    for (const pid of parentIds) {
      const parentName = (byId.get(pid)?.name ?? "").trim();
      if (parentName) names.add(parentName);
    }
  }
  return [...names];
}

export type MentoringAccess =
  | { ok: true; via: "HOD" | "MENTOR"; student: StudentRecord }
  | { ok: false; status: 403 | 404; error: string };

/** Loads a student and decides whether `session` may see / write their mentoring data. */
export async function authorizeMentoringStudent(
  db: Firestore,
  session: { collegeId: string; uid: string; role: string },
  studentId: string
): Promise<MentoringAccess> {
  const snap = await db.collection("colleges").doc(session.collegeId).collection("students").doc(studentId).get();
  if (!snap.exists) return { ok: false, status: 404, error: "Student not found. The record may have been deleted." };
  const student = { ...(snap.data() as StudentRecord), id: snap.id };

  if (student.mentorUid && student.mentorUid === session.uid) return { ok: true, via: "MENTOR", student };

  if (session.role === "HOD") {
    const { canManage } = await loadHodStudentScope(db, session.collegeId, session.uid);
    if (await canManage(student)) return { ok: true, via: "HOD", student };
  }
  return { ok: false, status: 403, error: "You are not this student's counsellor" };
}

/** True when `session` is the HOD who manages this student - the only person who may correct details the student's own record holds. */
export async function isManagingHod(
  db: Firestore,
  session: { collegeId: string; uid: string; role: string },
  student: Pick<StudentRecord, "department" | "year" | "courseId">
): Promise<boolean> {
  if (session.role !== "HOD") return false;
  const { canManage } = await loadHodStudentScope(db, session.collegeId, session.uid);
  return canManage(student);
}
