import type { TeachingAssignment } from "@/types";

/**
 * True when one of `facultyIds` (a login uid and / or its FacultyMember doc id) holds a current teaching assignment in
 * the section - the same rule as the class list in class-work-records/sections.
 */
export async function teachesSection(
  collegeRef: FirebaseFirestore.DocumentReference,
  sectionId: string,
  facultyIds: string[],
): Promise<boolean> {
  if (!sectionId || facultyIds.length === 0) return false;
  const snap = await collegeRef.collection("teachingAssignments").where("facultyId", "in", facultyIds).get();
  return snap.docs.some((d) => {
    const a = d.data() as TeachingAssignment;
    return !a.isPast && a.sectionId === sectionId;
  });
}
