import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { hodOwnsYear } from "@/lib/departments/hodYear";
import { isTimetableIncharge } from "@/lib/departments/timetableIncharge";
import type { Section } from "@/types";

// Who may manage a section: its faculty incharge or the HOD of its department - and, only where the caller says so
// (`allowTimetableIncharge`, the lab-batch routes), the Timetable Incharge the HOD gave its course and year to.
// Other users of this guard (class representatives) are unchanged.
export async function authorizedSection(
  session: { collegeId: string; uid: string; role: string },
  sectionId: string,
  options: { allowTimetableIncharge?: boolean } = {},
): Promise<{ section: Section } | { error: NextResponse }> {
  const db = getAdminDb();
  const snap = await db.collection("colleges").doc(session.collegeId).collection("sections").doc(sectionId).get();
  if (!snap.exists) return { error: NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 }) };
  const section = { id: snap.id, ...snap.data() } as Section;
  if (session.role === "HOD") {
    const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
    if (!(await hodOwnsYear(db, session.collegeId, scope, section))) {
      return { error: NextResponse.json({ error: "This section is not in your department." }, { status: 403 }) };
    }
  } else if (!(await isInchargeOfSection(session, section, options.allowTimetableIncharge === true))) {
    const who = options.allowTimetableIncharge ? "the faculty incharge or Timetable Incharge" : "the faculty incharge";
    return { error: NextResponse.json({ error: `You are not ${who} of this section.` }, { status: 403 }) };
  }
  return { section };
}

/** A faculty / staff login: the section's faculty incharge (Section.facultyInchargeUid holds their login uid or, on
 *  older records, their FacultyMember doc id) or the Timetable Incharge of the section's course + year. */
async function isInchargeOfSection(
  session: { collegeId: string; uid: string },
  section: Section,
  allowTimetableIncharge: boolean,
): Promise<boolean> {
  const db = getAdminDb();
  if (section.facultyInchargeUid) {
    const candidateIds = await getFacultyIdCandidates(db, session.collegeId, session.uid);
    if (candidateIds.includes(section.facultyInchargeUid)) return true;
  }
  if (allowTimetableIncharge && section.courseId && section.year != null) {
    return isTimetableIncharge(db, session.collegeId, session.uid, section.courseId, Number(section.year));
  }
  return false;
}
