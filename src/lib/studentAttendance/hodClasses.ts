import { canHodManageFacultyDepartment, type HodDepartmentScope } from "@/lib/departments/scope";
import { scopedSections } from "@/lib/dashboard/hodDashboardServer";

// "Is this class the HOD's?" for correcting student attendance (Edit Attendance): the class's SECTION decides, never
// the teacher's department - the same sections the HOD dashboard / Day Report show (scopedSections: own departments,
// sub-departments, and a coordinated branch's shared year only - canHodEditDepartmentYear). A class with no section
// doc falls back to its department being the HOD's own / a sub-department (the earlier rule).

type Db = FirebaseFirestore.Firestore;

/** The HOD's class (section) ids. */
export async function hodClassSectionIds(db: Db, collegeId: string, uid: string): Promise<Set<string>> {
  const { sections } = await scopedSections(db, collegeId, { kind: "hod", uid });
  return new Set(sections.map((s) => s.id));
}

export async function hodOwnsClass(
  db: Db, collegeId: string, uid: string, scope: HodDepartmentScope,
  cls: { sectionId?: string | null; department?: string | null },
): Promise<boolean> {
  if (canHodManageFacultyDepartment(scope, cls.department ?? "")) return true;
  if (!cls.sectionId) return false;
  return (await hodClassSectionIds(db, collegeId, uid)).has(cls.sectionId);
}
