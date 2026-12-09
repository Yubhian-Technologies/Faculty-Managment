import type { Section, TeachingAssignment, TimetableSlot } from "@/types";

// A group's elective period is stored once (openElectiveSlots) and shown in every section it touches. This turns it
// into display-only timetable entries for one section: one per SUBJECT of the period (its name, the short code, and
// the faculty of that subject's batches joined by " / "). Never written anywhere - the grids just draw them.

export interface ElectiveMemberSection { id: string; department: string; name: string; courseId: string; courseName?: string; year: number }

export interface ElectiveSlotDoc {
  id: string;
  groupId?: string;
  groupName?: string;
  memberSections?: ElectiveMemberSection[];
  academicYear?: string;
  semester?: number | null;
  day: string;
  periodNumber: number;
  batches: { batch: string; facultyId: string; facultyName: string; subjectId?: string; subjectName?: string; subjectCode?: string }[];
}

/** A student sees only the group periods of groups they are enrolled in, and only their own subject (and batch, once set). */
export function narrowToStudent(
  slots: ElectiveSlotDoc[],
  enrolments: { groupId: string; subjectId: string; electiveBatch?: string }[],
): ElectiveSlotDoc[] {
  const out: ElectiveSlotDoc[] = [];
  for (const slot of slots) {
    const mine = enrolments.find((e) => e.groupId === slot.groupId);
    if (!mine) continue;
    const batches = slot.batches.filter((b) => b.subjectId === mine.subjectId && (!mine.electiveBatch || b.batch === mine.electiveBatch));
    if (batches.length > 0) out.push({ ...slot, batches });
  }
  return out;
}

/** A faculty member sees only the group periods where one of their batches is taught by them. */
export function narrowToFaculty(slots: ElectiveSlotDoc[], facultyId: string): ElectiveSlotDoc[] {
  const out: ElectiveSlotDoc[] = [];
  for (const slot of slots) {
    const batches = slot.batches.filter((b) => b.facultyId === facultyId);
    if (batches.length > 0) out.push({ ...slot, batches });
  }
  return out;
}

/** "IT B + C" - the sections of a group period, names grouped by department. */
export function memberSectionsLabel(sections: ElectiveMemberSection[]): string {
  const byDepartment = new Map<string, string[]>();
  for (const s of sections) byDepartment.set(s.department, [...(byDepartment.get(s.department) ?? []), s.name]);
  return [...byDepartment].map(([department, names]) => `${department} ${[...new Set(names)].sort().join(" + ")}`).join(", ");
}

/**
 * A faculty member's timetable: one display slot per (period, subject) they teach, plus a display-only assignment for it
 * (the faculty grid, PDF and Excel read the course / section label from the assignment). Never counted as teaching load.
 */
export function electiveFacultyView(slots: ElectiveSlotDoc[]): { slots: TimetableSlot[]; assignments: TeachingAssignment[] } {
  const outSlots: TimetableSlot[] = [];
  const outAssignments: TeachingAssignment[] = [];
  for (const slot of slots) {
    const first = slot.memberSections?.[0];
    const bySubject = new Map<string, ElectiveSlotDoc["batches"]>();
    for (const b of slot.batches) {
      const key = b.subjectId || b.batch;
      bySubject.set(key, [...(bySubject.get(key) ?? []), b]);
    }
    for (const [key, list] of bySubject) {
      const id = `elective_${slot.id}_${key}`;
      const base = {
        facultyId: list[0].facultyId,
        facultyName: [...new Set(list.map((b) => b.facultyName))].join(" / "),
        department: first?.department ?? "",
        courseId: first?.courseId ?? "",
        year: first?.year ?? 0,
        sectionId: first?.id ?? "",
        subjectId: list[0].subjectId ?? "",
        subjectName: list[0].subjectName || slot.groupName || "Elective",
        semester: slot.semester ?? null,
      };
      outSlots.push({
        ...base, id, collegeId: "", assignmentId: id, day: slot.day, periodNumber: slot.periodNumber,
        displayCode: list[0].subjectCode || undefined, source: "MANUAL", isPinned: true, academicYear: slot.academicYear,
      } as unknown as TimetableSlot);
      outAssignments.push({
        ...base, id, collegeId: "", sectionName: memberSectionsLabel(slot.memberSections ?? []),
        subjectCode: list[0].subjectCode ?? "", shortCode: list[0].subjectCode || undefined, hoursPerWeek: 1, timetableSemester: slot.semester ?? undefined,
      } as unknown as TeachingAssignment);
    }
  }
  return { slots: outSlots, assignments: outAssignments };
}

export function electiveDisplaySlots(
  section: Pick<Section, "id" | "courseId" | "year" | "department">,
  slots: ElectiveSlotDoc[],
): TimetableSlot[] {
  const out: TimetableSlot[] = [];
  for (const slot of slots) {
    const bySubject = new Map<string, ElectiveSlotDoc["batches"]>();
    for (const b of slot.batches) {
      const key = b.subjectId || b.batch;
      bySubject.set(key, [...(bySubject.get(key) ?? []), b]);
    }
    for (const [key, list] of bySubject) {
      out.push({
        id: `elective_${slot.id}_${key}`,
        collegeId: "",
        department: section.department,
        assignmentId: "",
        facultyId: list[0].facultyId,
        facultyName: [...new Set(list.map((b) => b.facultyName))].join(" / "),
        courseId: section.courseId,
        year: section.year,
        sectionId: section.id,
        subjectId: list[0].subjectId ?? "",
        subjectName: list[0].subjectName || slot.groupName || "Elective",
        displayCode: list[0].subjectCode || undefined,
        day: slot.day,
        periodNumber: slot.periodNumber,
        source: "MANUAL",
        isPinned: true,
        semester: slot.semester ?? null,
        academicYear: slot.academicYear,
      } as unknown as TimetableSlot);
    }
  }
  return out;
}
