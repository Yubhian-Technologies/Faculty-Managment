import { facultyGroupsOn } from "@/lib/faculty/facultyGroupsSwitch";
import { isNonTeachingFaculty } from "@/lib/faculty/facultyGroup";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { facultyManageableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";
import { assignmentSemesterClassifier } from "@/lib/teaching/assignmentSemester";
import { midEndedAssignmentIds } from "@/lib/timetable/slotScope";
import { replaceAssignmentFaculty, replaceBlockedReason } from "@/lib/teaching/replaceFaculty";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { canMarkStatus } from "@/lib/faculty/officeOnly";
import { loadHodStudentScope } from "@/lib/mentoring/access";
import { announceMentorChange } from "@/lib/mentoring/assignMentor";
import { syncForStudents } from "@/lib/counselling/server";
import { invalidateSectionRosterCache } from "@/lib/students/sectionRosterCache";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { isFacultyAvailable, type StudentRecord } from "@/types";

// HOD transfer requests: the HOD of the person's department says what stays with them and what another faculty member
// of the department takes over (teaching assignments, counselees), and sends them to another department. Nothing
// changes until that department's HOD accepts.

export interface HandoverChoices {
  /** Assignment id -> the faculty record that takes it over. Absent = it stays with the person. */
  assignments: Record<string, string>;
  /** Counselee group key -> the counsellor's faculty record. Absent = stays with the person. */
  counselees: Record<string, string>;
}

export interface TransferRequest {
  facultyId: string;
  facultyName: string;
  fromDepartment: string;
  toDepartment: string;
  toDepartmentId: string;
  reason: string;
  handover: HandoverChoices;
  /** What was chosen, in words, for both HODs to read. */
  summary: string[];
  status: "PENDING" | "PROCESSING" | "ACCEPTED" | "REJECTED" | "CANCELLED";
  requestedBy: string;
  requestedByName: string;
  requestedAt: Date;
  decidedByName?: string;
  decisionNote?: string;
  /** Items chosen for handover that could not move on acceptance; they stay with the person. */
  notMoved?: string[];
}

type Fac = { name?: string; legalName?: string; honorific?: string; department?: string; departmentId?: string; userUid?: string; status?: string; employeeCategory?: string; officeOnly?: { reason?: string } };
export type Colleague = { id: string; name: string; department: string; hasLogin: boolean };

export const counseleeKey = (s: Pick<StudentRecord, "department" | "year" | "section">) => `${s.department ?? ""}|${s.year ?? ""}|${s.section ?? ""}`;
export const counseleeLabel = (key: string) => {
  const [department, year, section] = key.split("|");
  return [department, year ? `Year ${year}` : "", section ? `Section ${section}` : ""].filter(Boolean).join(" · ");
};

const col = (db: Firestore, c: string) => db.collection("colleges").doc(c);
const nameOf = (f: Fac) => facultyDisplayName(f) || f.name || "";

export async function sourceDepartments(db: Firestore, collegeId: string, uid: string) {
  const scope = await getHodDepartmentScope(db, collegeId, uid);
  return { scope, names: facultyManageableDepartmentNames(scope) };
}

/** Faculty of these departments who can take work over (never office-only, never the person leaving). */
export async function colleagues(db: Firestore, collegeId: string, departments: string[], exceptId: string): Promise<Colleague[]> {
  const snap = await col(db, collegeId).collection("facultyMembers").get();
  const groupsOn = await facultyGroupsOn(db, collegeId);
  return snap.docs
    .filter((d) => d.id !== exceptId)
    .map((d) => ({ id: d.id, f: d.data() as Fac }))
    .filter(({ f }) => departments.includes(f.department ?? "") && isFacultyAvailable(f.status) && !isNonTeachingFaculty(f, groupsOn))
    .map(({ id, f }) => ({ id, name: nameOf(f), department: f.department ?? "", hasLogin: !!f.userUid }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface HandoverItem { id: string; label: string; blocked?: string }

/** What the person holds now that can be handed over: current teaching assignments and counselees (by section). */
export async function handoverItems(db: Firestore, collegeId: string, hodUid: string, facultyId: string, userUid: string | null) {
  const college = col(db, collegeId);
  const status = assignmentSemesterClassifier(db, collegeId);
  const [assignmentSnap, midEnded] = await Promise.all([
    college.collection("teachingAssignments").where("facultyId", "==", facultyId).get(),
    midEndedAssignmentIds(db, collegeId),
  ]);
  const assignments: HandoverItem[] = [];
  for (const d of assignmentSnap.docs) {
    const a = d.data() as { sectionId?: string; isPast?: boolean; counselling?: boolean; subjectName?: string; sectionName?: string; department?: string; year?: number; courseId?: string; timetableSemester?: number };
    // Counselling assignments follow the counselees; a finished semester's or finished mid's subject is history.
    if (a.isPast || !a.sectionId || a.counselling || midEnded.has(d.id) || (await status(a)) === "ENDED") continue;
    const slots = await college.collection("timetableSlots").where("assignmentId", "==", d.id).get();
    const blocked = await replaceBlockedReason(db, collegeId, d.id, facultyId, slots.docs.map((s) => s.id));
    assignments.push({
      id: d.id,
      label: [a.subjectName, a.department, a.year ? `Year ${a.year}` : "", a.sectionName ? `Section ${a.sectionName}` : "", `${slots.size} period${slots.size === 1 ? "" : "s"} a week`].filter(Boolean).join(" · "),
      ...(blocked ? { blocked } : {}),
    });
  }

  const groups = new Map<string, string[]>();
  if (userUid) {
    const [{ canAssign }, students] = await Promise.all([
      loadHodStudentScope(db, collegeId, hodUid),
      college.collection("students").where("mentorUid", "==", userUid).get(),
    ]);
    for (const d of students.docs) {
      const s = d.data() as StudentRecord;
      if (s.status === "GRADUATED" || !(await canAssign(s))) continue;
      groups.set(counseleeKey(s), [...(groups.get(counseleeKey(s)) ?? []), d.id]);
    }
  }
  const counselees: HandoverItem[] = [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, ids]) => ({ id, label: `${counseleeLabel(id)} · ${ids.length} student${ids.length === 1 ? "" : "s"}` }));
  return { assignments, counselees };
}

/**
 * Hands over what was chosen. One item that can't move (class open today, pending swap, substitute set) is reported
 * and stays with the person; the others still move. Safe to run again.
 */
export async function applyHandover(
  db: Firestore,
  session: { collegeId: string; uid: string; email?: string },
  request: TransferRequest,
  actorName: string,
): Promise<string[]> {
  const { collegeId } = session;
  const groupsOn = await facultyGroupsOn(db, collegeId);
  const college = col(db, collegeId);
  const notMoved: string[] = [];
  const person = (await college.collection("facultyMembers").doc(request.facultyId).get()).data() as Fac | undefined;

  for (const [assignmentId, newFacultyId] of Object.entries(request.handover.assignments)) {
    const a = (await college.collection("teachingAssignments").doc(assignmentId).get()).data() as { facultyId?: string; subjectName?: string; sectionName?: string } | undefined;
    if (!a || a.facultyId !== request.facultyId) continue;
    const what = `${a.subjectName ?? "Subject"}${a.sectionName ? ` (Section ${a.sectionName})` : ""}`;
    const to = (await college.collection("facultyMembers").doc(newFacultyId).get()).data() as Fac | undefined;
    if (!to || isNonTeachingFaculty(to, groupsOn)) { notMoved.push(`${what}: the chosen faculty member is no longer available.`); continue; }
    const result = await replaceAssignmentFaculty({ db, collegeId, assignmentId, newFacultyId, reason: request.reason, writer: { uid: session.uid, name: actorName } });
    if (!result.ok) { notMoved.push(`${what}: ${result.error}`); continue; }
    await writeAuditLogSafe(db, collegeId, {
      action: "TEACHING_ASSIGNMENT_FACULTY_REPLACED", performedBy: session.uid, performedByName: actorName, targetId: assignmentId,
      details: { fromFacultyId: request.facultyId, fromFacultyName: request.facultyName, toFacultyId: newFacultyId, toFacultyName: result.toFacultyName, subjectName: a.subjectName, sectionName: a.sectionName, slotCount: result.slotCount, reason: request.reason },
    });
  }

  if (person?.userUid && Object.keys(request.handover.counselees).length) {
    const students = await college.collection("students").where("mentorUid", "==", person.userUid).get();
    const batch = new ChunkedBatch(db);
    const moved = new Map<string, { mentorUid: string; mentorName: string; ids: string[]; records: StudentRecord[] }>();
    const unavailable = new Set<string>();
    for (const d of students.docs) {
      const s = d.data() as StudentRecord;
      const key = counseleeKey(s);
      const facultyId = request.handover.counselees[key];
      if (!facultyId || s.status === "GRADUATED") continue;
      const to = (await college.collection("facultyMembers").doc(facultyId).get()).data() as Fac | undefined;
      if (!to?.userUid || !canMarkStatus(to.status) || isNonTeachingFaculty(to, groupsOn)) { unavailable.add(key); continue; }
      const group = moved.get(to.userUid) ?? { mentorUid: to.userUid, mentorName: nameOf(to), ids: [], records: [] };
      group.ids.push(d.id);
      group.records.push(s);
      moved.set(to.userUid, group);
      batch.update(d.ref, { mentorUid: group.mentorUid, mentorName: group.mentorName, mentorAssignedBy: session.uid, mentorAssignedAt: new Date(), mentorBeforeDiscontinue: FieldValue.delete() });
    }
    await batch.commit();
    for (const key of unavailable) notMoved.push(`Counselees of ${counseleeLabel(key)}: the chosen counsellor is no longer available.`);
    if (moved.size) invalidateSectionRosterCache(collegeId);
    for (const g of moved.values()) {
      await announceMentorChange(db, session, { mentorUid: g.mentorUid, mentorName: g.mentorName, studentIds: g.ids, movedFrom: { [person.userUid]: g.ids.length } });
      await syncForStudents(db, collegeId, g.records, { uid: session.uid });
    }
  }
  return notMoved;
}
