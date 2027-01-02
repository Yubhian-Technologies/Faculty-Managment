import { periodsTouch } from "@/lib/timetable/periodAdjacency";

export interface CompletionGroupableRow {
  assignmentId: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  facultyId?: string;
  labBatch?: string | null;
  electiveGroupId?: string | null;
  electiveBatch?: string | null;
  subjectName?: string;
}

/**
 * Groups back-to-back periods of one class (same assignment, same teacher, same lab batch, next period number with
 * touching clock times — never across a Lunch or Short Break) into one card. In By Faculty mode (`mergeElectives`),
 * all sections of the same open-elective batch in the same or back-to-back periods also merge into one card.
 */
export function groupCompletionPeriods<T extends CompletionGroupableRow>(rows: readonly T[], mergeElectives = false): T[][] {
  const groups: T[][] = [];
  for (const p of [...rows].sort((a, b) => a.periodNumber - b.periodNumber)) {
    const isElective = mergeElectives && !!p.electiveGroupId && !!p.electiveBatch;
    const last = groups.find((g) => {
      const prev = g[g.length - 1];
      if ((prev.labBatch ?? null) !== (p.labBatch ?? null)) return false;
      if (isElective) {
        return (
          prev.electiveGroupId === p.electiveGroupId &&
          prev.electiveBatch === p.electiveBatch &&
          // Two subjects of a group may use the same batch name.
          prev.subjectName === p.subjectName &&
          prev.facultyId === p.facultyId &&
          // The same period (one batch across sections) or the next one - but across a Lunch / Short Break it is a new card.
          (p.periodNumber === prev.periodNumber || (p.periodNumber === prev.periodNumber + 1 && periodsTouch(prev.endTime, p.startTime)))
        );
      }
      return (
        prev.assignmentId === p.assignmentId &&
        prev.facultyId === p.facultyId &&
        p.periodNumber === prev.periodNumber + 1 &&
        periodsTouch(prev.endTime, p.startTime)
      );
    });
    if (last) last.push(p);
    else groups.push([p]);
  }
  return groups;
}
