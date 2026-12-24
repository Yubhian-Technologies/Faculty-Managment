import { compareSubjects } from "@/lib/subjects/subjectOrder";
import { usableDocIds } from "@/lib/firestore/reservedIds";
import type { Section, SectionLabBatchSetting, TeachingAssignment, TimetableSlot } from "@/types";
import { getAdminDb } from "@/lib/firebase/admin";
import { fetchSectionStudents } from "@/lib/students/sectionRoster";
import { activeSlotsOn } from "@/lib/timetable/slotScope";
import { istDateKey } from "@/lib/attendance/istTime";
import { matchesCurrentAcademicYear } from "@/lib/college/academicSession";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { assignmentSemesterClassifier, assignmentSemesterStatus } from "@/lib/teaching/assignmentSemester";
import { LAB_BATCH_SETTINGS, labBatchSettingId, normalizeBatch } from "./labBatchMode";
import { sideBySideLabPeriods, type LabPeriod } from "./labPeriodBatches";

// Server reads behind Students -> Lab Batches (section-lab-batch-settings routes): the section's labs, its batch
// labels, and the periods where two of its labs run side by side.

export interface LabInfo {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  /** The lab's current faculty in this section (one assignment each). */
  faculty: { facultyId: string; facultyName: string }[];
}

/** The distinct lab (PRACTICAL) subjects currently taught in the section, with the faculty teaching each. A finished
 *  semester's labs are left out - only the running (or next) semester's labs are divided into batches. */
export async function labsOfSection(collegeId: string, sectionId: string): Promise<LabInfo[]> {
  const db = getAdminDb();
  const collegeRef = db.collection("colleges").doc(collegeId);
  const snap = await collegeRef.collection("teachingAssignments").where("sectionId", "==", sectionId).get();
  const semesterStatus = assignmentSemesterClassifier(db, collegeId);
  const candidates = snap.docs.map((d) => d.data() as TeachingAssignment).filter((a) => !a.isPast && a.subjectId);
  const ended = await Promise.all(candidates.map(async (a) => (await semesterStatus(a)) === "ENDED"));
  const current = candidates.filter((_, i) => !ended[i]);
  const subjectIds = usableDocIds(new Set(current.map((a) => a.subjectId)));
  if (subjectIds.length === 0) return [];
  const subjectSnaps = await db.getAll(...subjectIds.map((id) => collegeRef.collection("subjects").doc(id)));
  return subjectSnaps
    .filter((s) => s.exists && (s.data() as { type?: string }).type === "PRACTICAL")
    .map((s) => {
      const d = s.data() as { name?: string; code?: string };
      const seen = new Set<string>();
      const faculty = current
        .filter((a) => a.subjectId === s.id && a.facultyId && !seen.has(a.facultyId) && !!seen.add(a.facultyId))
        .map((a) => ({ facultyId: a.facultyId, facultyName: a.facultyName ?? "" }))
        .sort((x, y) => x.facultyName.localeCompare(y.facultyName));
      return { subjectId: s.id, subjectName: d.name ?? "", subjectCode: d.code ?? "", faculty };
    })
    .sort((a, b) => compareSubjects({ name: a.subjectName, code: a.subjectCode }, { name: b.subjectName, code: b.subjectCode }));
}

/** The lab batch labels set up for this section (saved list + whatever students carry), de-duplicated case-insensitively. */
export async function batchesOfSection(collegeId: string, section: Section): Promise<string[]> {
  const db = getAdminDb();
  const students = await fetchSectionStudents(db.collection("colleges").doc(collegeId), {
    department: section.department, sectionName: section.name, year: section.year, courseId: section.courseId,
  });
  const byKey = new Map<string, string>();
  // The batches set up for the section, even ones no student is in yet...
  for (const label of section.labBatches ?? []) {
    const l = label.trim();
    if (l && !byKey.has(normalizeBatch(l))) byKey.set(normalizeBatch(l), l);
  }
  // ...plus any a student already carries.
  for (const s of students) {
    const label = (s.labBatch ?? "").trim();
    if (label && !byKey.has(normalizeBatch(label))) byKey.set(normalizeBatch(label), label);
  }
  return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}


/** The section's live timetable periods where 2+ labs run together, with the batch chosen for each lab, plus the
 *  section's batch labels. */
export async function sectionLabPeriods(collegeId: string, section: Section & { id: string }): Promise<{ periods: LabPeriod[]; batches: string[] }> {
  const db = getAdminDb();
  const col = db.collection("colleges").doc(collegeId);
  const [labs, batches, slotSnap] = await Promise.all([
    labsOfSection(collegeId, section.id),
    batchesOfSection(collegeId, section),
    col.collection("timetableSlots").where("sectionId", "==", section.id).get(),
  ]);
  // One lab is enough now: two faculty may take it in the same period (each a batch).
  if (labs.length < 1) return { periods: [], batches };
  const labIds = new Set(labs.map((l) => l.subjectId));
  // Slots of an earlier academic year (the cohort before) are history, never a period to divide.
  const academicYear = await resolveCollegeAcademicYear(db, collegeId);
  const slots = slotSnap.docs
    .map((d) => d.data() as TimetableSlot)
    .filter((s) => labIds.has(s.subjectId) && matchesCurrentAcademicYear(s.academicYear, academicYear));
  const live = await activeSlotsOn(db, collegeId, slots, istDateKey(new Date()));
  const settings = await db.getAll(...labs.map((l) => col.collection(LAB_BATCH_SETTINGS).doc(labBatchSettingId(section.id, l.subjectId))));
  const settingBySubject = new Map(settings.filter((s) => s.exists).map((s) => [(s.data() as SectionLabBatchSetting).subjectId, s.data() as SectionLabBatchSetting]));
  const periods = sideBySideLabPeriods(live, labs.map((l) => ({
    ...l,
    batchWise: settingBySubject.has(l.subjectId) ? settingBySubject.get(l.subjectId)!.batchWise !== false : false,
    batchByPeriod: settingBySubject.get(l.subjectId)?.batchByPeriod,
    batchByPeriodFaculty: settingBySubject.get(l.subjectId)?.batchByPeriodFaculty,
  })));
  // Say where each semester stands, list the running one first, then the one still to start. A finished semester's
  // periods are not shown: its labs are no longer taught, so there is nothing left to divide.
  if (periods.some((p) => p.semester != null)) {
    const timing = await loadEffectiveTiming(db, collegeId, section.courseId, Number(section.year));
    for (const p of periods) {
      if (p.semester != null) p.semesterStatus = assignmentSemesterStatus({ timetableSemester: p.semester }, timing);
    }
    const rank = (p: LabPeriod) => (p.semesterStatus === "CURRENT" ? 0 : p.semesterStatus === "UPCOMING" ? 1 : 2);
    periods.sort((a, b) => rank(a) - rank(b));
    return { periods: periods.filter((p) => p.semesterStatus !== "ENDED"), batches };
  }
  return { periods, batches };
}
