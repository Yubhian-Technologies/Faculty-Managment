import type { TeachingAssignment, TimetableSlot } from "@/types";

// A group's elective period is stored once (openElectiveSlots). Placing it also creates a normal timetable slot and
// assignment per batch in every section the batch sits in (that is what sections, students and attendance read). This
// file only builds the FACULTY's own display of it: one entry per period and subject across all those sections.

export interface ElectiveMemberSection { id: string; department: string; name: string; courseId: string; courseName?: string; year: number }

export interface ElectiveSlotDoc {
  id: string;
  groupId?: string;
  groupName?: string;
  memberSections?: ElectiveMemberSection[];
  /** Per batch: the sections its students sit in (each has a normal slot + assignment). */
  batchSections?: Record<string, string[]>;
  academicYear?: string;
  semester?: number | null;
  day: string;
  periodNumber: number;
  batches: { batch: string; facultyId: string; facultyName: string; subjectId?: string; subjectName?: string; subjectCode?: string }[];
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
        // Set by the upcoming view (GET teaching-assignments?upcoming=1): the semester's Class-Work Start.
        ...((slot as { upcomingFrom?: string }).upcomingFrom ? { upcomingFrom: (slot as { upcomingFrom?: string }).upcomingFrom } : {}),
      } as unknown as TimetableSlot);
      outAssignments.push({
        ...base, id, collegeId: "", sectionName: memberSectionsLabel(slot.memberSections ?? []),
        subjectCode: list[0].subjectCode ?? "", shortCode: list[0].subjectCode || undefined, hoursPerWeek: 1, timetableSemester: slot.semester ?? undefined,
      } as unknown as TeachingAssignment);
    }
  }
  return { slots: outSlots, assignments: outAssignments };
}
