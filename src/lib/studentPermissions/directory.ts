import type { Firestore } from "firebase-admin/firestore";
import { editableDepartmentNames, facultyManageableDepartmentNames, getHodDepartmentScope, type HodDepartmentScope } from "@/lib/departments/scope";
import { canHodEditDepartmentYear, resolveBranchYearOwner, departmentOwnsYearDirectly, type DepartmentYearRow } from "@/lib/departments/managedBranches";
import { cachedCollectionDocs } from "@/lib/firestore/sharedReads";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import type { StudentRecord } from "@/types";
import type { ActingUser } from "./types";

// Everything the permission module needs to know about OTHER modules' data
// (students, sections, departments, who heads what). Kept in one file so the
// use-cases depend on these functions, not on how those records are stored.

export type SectionOwner = { department: string; inchargeUid?: string };

export async function loadStudentByUid(db: Firestore, collegeId: string, uid: string) {
  const snap = await db.collection("colleges").doc(collegeId).collection("students").where("uid", "==", uid).limit(1).get();
  return snap.empty ? null : { ...(snap.docs[0].data() as StudentRecord), id: snap.docs[0].id };
}

export async function loadStudentsByIds(db: Firestore, collegeId: string, ids: string[]) {
  const col = db.collection("colleges").doc(collegeId).collection("students");
  const snaps = await db.getAll(...ids.map((id) => col.doc(id)));
  return snaps.filter((s) => s.exists).map((s) => ({ ...(s.data() as StudentRecord), id: s.id }));
}

/** The section this student represents as a Class Representative, or null when they are not one (or their section can't be resolved). */
export async function representedSectionOf(db: Firestore, collegeId: string, student: StudentRecord & { id: string }) {
  const sec = await findCurrentSectionDoc(db, collegeId, student);
  const data = sec?.data() as { department: string; name: string; year: number; classRepresentatives?: { studentId: string }[] } | undefined;
  return data?.classRepresentatives?.some((r) => r.studentId === student.id) ? data : null;
}

/** The department that actually owns the student's section (the approver's department), and its class incharge. */
export async function ownershipOf(db: Firestore, collegeId: string, s: StudentRecord, cache: Map<string, SectionOwner>): Promise<SectionOwner> {
  const key = `${s.department}|${s.secondaryDepartment ?? ""}|${s.section}|${s.year}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const sec = await findCurrentSectionDoc(db, collegeId, s);
  const data = sec?.data() as { department?: string; facultyInchargeUid?: string } | undefined;
  const out = { department: data?.department || s.department, inchargeUid: data?.facultyInchargeUid || undefined };
  // The approving department is the one that owns the section. If that is neither the student's own department nor their
  // core branch, the data is inconsistent and the request goes to a department the student isn't in - make that visible.
  if (out.department !== s.department && out.department !== s.secondaryDepartment) {
    console.warn(`[studentPermissions] routing to "${out.department}" for a student of "${s.department}"${s.secondaryDepartment ? ` / "${s.secondaryDepartment}"` : ""} (section ${s.section}, year ${s.year})`);
  }
  cache.set(key, out);
  return out;
}

/** What decides which HOD a department's year belongs to: the departments, and each course's catalog entry. */
export type YearRules = { departments: DepartmentYearRow[]; catalogOf: (courseId?: string) => string | undefined };

export async function loadYearRules(db: Firestore, collegeId: string): Promise<YearRules> {
  const [depts, courses] = await Promise.all([cachedCollectionDocs(db, collegeId, "departments"), cachedCollectionDocs(db, collegeId, "courses")]);
  const catalog = new Map(courses.map((c) => [c.id, (c.data() as { catalogId?: string }).catalogId] as const));
  return {
    departments: depts.map((d) => ({ id: d.id, ...(d.data() as object) })) as DepartmentYearRow[],
    catalogOf: (id) => (id ? catalog.get(id) : undefined),
  };
}

type YearOf = { year: number; courseId?: string };
type ScopedRequest = { scope: string; payload: { students: YearOf[] } };

/**
 * Is this request this HOD's? A shared year belongs to the department that manages it (Basic Science for a 1st year),
 * every other year to the branch's own HOD. `some`: a request raised before groups were split by owner may mix years.
 */
export function hodOwnsRequest(scope: HodDepartmentScope, rules: YearRules, req: ScopedRequest): boolean {
  return req.payload.students.some((s) => canHodEditDepartmentYear(scope, rules.departments, req.scope, s.year, rules.catalogOf(s.courseId)));
}

/** The department whose HOD answers for `department` at this student's year. */
export function yearOwnerOf(rules: YearRules, department: string, s: YearOf): string {
  if (departmentOwnsYearDirectly(rules.departments, department, s.year)) return department;
  return resolveBranchYearOwner(rules.departments, department, s.year, rules.catalogOf(s.courseId));
}

/** Is this login an HOD for this request? (activeOnly:false - an authorisation question, not "which department am I working in".) */
export async function headsRequest(db: Firestore, collegeId: string, uid: string, roles: readonly string[], req: ScopedRequest): Promise<boolean> {
  if (!roles.includes("HOD")) return false;
  const [scope, rules] = await Promise.all([getHodDepartmentScope(db, collegeId, uid, { activeOnly: false }), loadYearRules(db, collegeId)]);
  return hodOwnsRequest(scope, rules, req);
}

/** Keeps the requests that are this HOD's by department AND year. */
export async function filterHodRequests<T extends ScopedRequest>(db: Firestore, user: ActingUser, reqs: T[]): Promise<T[]> {
  if (reqs.length === 0) return reqs;
  const [scope, rules] = await Promise.all([getHodDepartmentScope(db, user.collegeId, user.uid, { activeOnly: false }), loadYearRules(db, user.collegeId)]);
  return reqs.filter((r) => hodOwnsRequest(scope, rules, r));
}

/** The HOD's own departments and sub-departments, without branches they manage for some years: faculty matters and settings. */
export async function ownDepartmentsOf(db: Firestore, user: ActingUser): Promise<string[]> {
  return facultyManageableDepartmentNames(await getHodDepartmentScope(db, user.collegeId, user.uid, { activeOnly: false }));
}

/** The departments this HOD may edit. */
export async function editableDepartmentsOf(db: Firestore, user: ActingUser): Promise<string[]> {
  return editableDepartmentNames(await getHodDepartmentScope(db, user.collegeId, user.uid, { activeOnly: false }));
}

export async function allDepartmentNames(db: Firestore, collegeId: string): Promise<string[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("departments").select("name").get();
  return snap.docs.map((d) => (d.data() as { name?: string }).name ?? "").filter(Boolean);
}
