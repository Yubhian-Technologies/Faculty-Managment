"use client";

import { useMemo } from "react";
import { ChevronRight } from "lucide-react";
import { formatDate } from "@/lib/utils";
import type { SemesterDuration, SubjectSemesterAssignment } from "@/types";
import { yearSemesterLabelIn, semesterInYearLabel } from "@/lib/academic/format";

interface SemesterColumnCardProps {
  semester: number;
  /** The course-year this column belongs to, and that year's own semester
   *  numbers - the label is that semester's POSITION within the year, since
   *  the stored number means different things at different colleges. */
  year: number;
  semestersInYear: number[];
  duration?: SemesterDuration;
  assignments: SubjectSemesterAssignment[];
  onClick: () => void;
  disabled?: boolean;
}

export function SemesterColumnCard({
  semester,
  year,
  semestersInYear,
  duration,
  assignments,
  onClick,
  disabled = false,
}: SemesterColumnCardProps) {
  const count = assignments.length;

  const totalCredits = useMemo(() => {
    return assignments.reduce((acc, curr) => acc + (curr.credits ?? 0), 0);
  }, [assignments]);

  const label = semesterInYearLabel(semestersInYear, semester, { format: "full" });
  const dates =
    duration?.startDate && duration?.endDate
      ? `${formatDate(duration.startDate)} to ${formatDate(duration.endDate)}`
      : "Dates not set";

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={`Semester ${yearSemesterLabelIn(year, semestersInYear, semester)}: ${count} subjects. View subjects.`}
      className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:grid-cols-[8rem_minmax(0,1fr)_auto_1rem]"
    >
      <span className="text-sm font-medium text-foreground">{label}</span>
      <span className="order-last col-span-2 text-xs text-muted-foreground tabular-nums sm:order-none sm:col-span-1">{dates}</span>
      <span className="text-sm text-muted-foreground tabular-nums">
        {count} {count === 1 ? "subject" : "subjects"} · {totalCredits} credits
      </span>
      <ChevronRight className="hidden size-4 text-muted-foreground sm:block" aria-hidden />
    </button>
  );
}
