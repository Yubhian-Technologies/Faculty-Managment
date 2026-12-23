import type { Firestore } from "firebase-admin/firestore";
import { cachedCollectionDocs } from "@/lib/firestore/sharedReads";
import { canHodEditDepartmentYear, resolveBranchYearOwner, departmentOwnsYearDirectly, type DepartmentYearRow } from "./managedBranches";
import { editableDepartmentNames, facultyManageableDepartmentNames, getHodDepartmentScope, type HodDepartmentScope } from "./scope";

// Which department - and so which HOD - answers for a class's YEAR, and which departments a HOD works in. Any feature that
// routes something about students to a HOD (permissions, event requests, the year-aware HOD checks) asks these functions,
// so the rule lives once.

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
/** Anything raised for students of a department (its `scope`) that carries those students' years. */
export type DepartmentScopedItem = { scope: string; payload: { students: YearOf[] } };

/**
 * Is this item this HOD's? A shared year belongs to the department that manages it (Basic Science for a 1st year),
 * every other year to the branch's own HOD. `some`: an item raised before groups were split by owner may mix years.
 */
export function hodOwnsItem(scope: HodDepartmentScope, rules: YearRules, item: DepartmentScopedItem): boolean {
  return item.payload.students.some((s) => canHodEditDepartmentYear(scope, rules.departments, item.scope, s.year, rules.catalogOf(s.courseId)));
}

/** The department whose HOD answers for `department` at this student's year. */
export function yearOwnerOf(rules: YearRules, department: string, s: YearOf): string {
  if (departmentOwnsYearDirectly(rules.departments, department, s.year)) return department;
  return resolveBranchYearOwner(rules.departments, department, s.year, rules.catalogOf(s.courseId));
}

/** Is this login an HOD for this item? (activeOnly:false - an authorisation question, not "which department am I working in".) */
export async function isHodOfItem(db: Firestore, collegeId: string, uid: string, roles: readonly string[], item: DepartmentScopedItem): Promise<boolean> {
  if (!roles.includes("HOD")) return false;
  const [scope, rules] = await Promise.all([getHodDepartmentScope(db, collegeId, uid, { activeOnly: false }), loadYearRules(db, collegeId)]);
  return hodOwnsItem(scope, rules, item);
}

type Who = { collegeId: string; uid: string };

/** The HOD's own departments and sub-departments, without branches they manage for some years: faculty matters and settings. */
export async function ownDepartmentsOf(db: Firestore, who: Who): Promise<string[]> {
  return facultyManageableDepartmentNames(await getHodDepartmentScope(db, who.collegeId, who.uid, { activeOnly: false }));
}

/** The departments this HOD may edit. */
export async function editableDepartmentsOf(db: Firestore, who: Who): Promise<string[]> {
  return editableDepartmentNames(await getHodDepartmentScope(db, who.collegeId, who.uid, { activeOnly: false }));
}

export async function allDepartmentNames(db: Firestore, collegeId: string): Promise<string[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("departments").select("name").get();
  return snap.docs.map((d) => (d.data() as { name?: string }).name ?? "").filter(Boolean);
}
