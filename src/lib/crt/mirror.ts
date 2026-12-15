import type { StudentAttendanceEntry, StudentAttendanceSession, TeachingAssignment } from "@/types";
import { shouldMirror } from "./rules";

// What happens to the subject's attendance when the CRT marker submits. A CRT session is kept in its own collection
// (crtAttendance), so nothing that counts attendance ever sees it. When the item says CRT counts for the subject, the
// marks are COPIED onto the subject's own session (studentAttendance, `mirroredFrom` = the CRT session), which is the
// only record the reports read - so each student is held and attended once for the period, never twice.

export const CRT_COLLECTION = "crtAttendance";
/** CRT assignment / session ids start with this (crt_<sectionId>_<itemId>), so a bare id says which collection it is in. */
export const isCrtId = (id: string) => id.startsWith("crt_");
/**
 * The counted session of a CRT period held on its own (no subject under it). One per section / day / period whoever of the
 * faculty handling it marked it, so students are held and attended once even when several faculty are given the period.
 */
export const crtOwnSessionId = (sectionId: string, date: string, periodNumber: number) => `crtown_${sectionId}_${date}_${periodNumber}`;

type HostSession = Pick<StudentAttendanceSession, "status" | "entries"> | null;

/** Can the subject's session be filled from CRT marks? Returns why not, in words the marker can read. */
export function decideMirror(
  countsForSubject: boolean,
  host: { isPast?: boolean; counselling?: boolean; crt?: boolean; subjectType?: string; electiveBatch?: string } | null,
  hostSession: HostSession,
): { mirror: boolean; why?: string } {
  const unsuitable = !!host && (host.isPast || host.counselling || host.crt || !!host.electiveBatch || (!!host.subjectType && host.subjectType !== "THEORY"));
  const submitted = hostSession?.status === "SUBMITTED";
  const first = shouldMirror({ countsForSubject }, !!host && !unsuitable, submitted);
  if (!first.mirror) {
    return { mirror: false, why: unsuitable ? "The subject in this period is a lab, elective or counselling class, so CRT is recorded on its own." : first.why };
  }
  // A draft the subject faculty already started with marks is theirs; never overwritten.
  if (hostSession?.status === "DRAFT" && hostSession.entries.some((e) => e.status != null)) {
    return { mirror: false, why: "The subject faculty has already started marking this period; CRT is recorded on its own." };
  }
  return { mirror: true };
}

export interface MirrorInput {
  crtSessionId: string;
  crt: Pick<StudentAttendanceSession, "collegeId" | "department" | "sectionId" | "sectionName" | "year" | "semester" | "academicYear" | "date" | "periodNumber" | "entries">;
  hostAssignmentId: string;
  host: Pick<TeachingAssignment, "subjectId" | "subjectName" | "subjectCode" | "facultyName">;
  /** The subject faculty's LOGIN uid (sessions are owned by uid, assignments by faculty record id). */
  hostFacultyUid: string;
  crtMarkerName: string;
  now: Date;
}

/** The subject's session as it would have been posted by the subject faculty - same students, same marks, topic CRT. */
export function buildMirrorSession(i: MirrorInput) {
  const entries: StudentAttendanceEntry[] = i.crt.entries.map((e) => ({ ...e }));
  const presentCount = entries.filter((e) => e.status === "PRESENT").length;
  return {
    collegeId: i.crt.collegeId,
    department: i.crt.department,
    assignmentId: i.hostAssignmentId,
    ...(i.crt.sectionId ? { sectionId: i.crt.sectionId } : {}),
    sectionName: i.crt.sectionName,
    ...(i.crt.year != null ? { year: i.crt.year } : {}),
    ...(i.crt.semester != null ? { semester: i.crt.semester } : {}),
    ...(i.crt.academicYear ? { academicYear: i.crt.academicYear } : {}),
    subjectId: i.host.subjectId,
    subjectName: i.host.subjectName,
    subjectCode: i.host.subjectCode,
    facultyId: i.hostFacultyUid,
    facultyName: i.host.facultyName ?? "",
    date: i.crt.date,
    periodNumber: i.crt.periodNumber,
    status: "SUBMITTED" as const,
    entries,
    totalStudents: entries.length,
    presentCount,
    classNotes: "CRT",
    mirroredFrom: i.crtSessionId,
    crtMarkerName: i.crtMarkerName,
    submittedAt: i.now,
    createdAt: i.now,
    updatedAt: i.now,
  };
}
