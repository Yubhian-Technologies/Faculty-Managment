"use client";

import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { SemesterColumnCard } from "./SemesterColumnCard";
import { formatTime12h } from "@/lib/utils";
import type { CourseYearBatchInfo } from "@/lib/college/courseYearBatch";
import type {
  Course,
  CourseYearTiming,
  SubjectSemesterAssignment,
  SemesterDuration,
} from "@/types";

interface CourseYearRowProps {
  course: Course;
  year: number;
  timing?: CourseYearTiming;
  batch: CourseYearBatchInfo | null;
  subjectAssignments: SubjectSemesterAssignment[];
  isInherited?: boolean;
  onEditTiming: () => void;
  onOpenSemesterSubjects: (semester: number) => void;
}

export function CourseYearRow({
  course,
  year,
  timing,
  batch,
  subjectAssignments,
  isInherited = false,
  onEditTiming,
  onOpenSemesterSubjects,
}: CourseYearRowProps) {
  // Only display semesters if actually configured in timing.semesters
  // or if subjects are assigned to this course & year.
  const semesters = useMemo((): { semester: number; duration?: SemesterDuration }[] => {
    if (timing?.semesters && timing.semesters.length > 0) {
      return timing.semesters
        .slice()
        .sort((a, b) => a.semester - b.semester)
        .map((s) => ({ semester: s.semester, duration: s }));
    }

    const assignedSemNumbers = Array.from(
      new Set(
        subjectAssignments
          .filter((a) => a.courseId === course.id && a.year === year)
          .map((a) => a.semester)
      )
    ).sort((a, b) => a - b);

    if (assignedSemNumbers.length > 0) {
      return assignedSemNumbers.map((s) => ({ semester: s }));
    }

    return [];
  }, [timing, subjectAssignments, course.id, year]);

  return (
    <section className="space-y-3 p-4 sm:p-6" aria-label={`Year ${year}`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h4 className="text-base font-medium text-foreground">Year {year}</h4>
          {batch && (
            <p className="text-xs text-muted-foreground">
              Batch {batch.label} ·{" "}
              {batch.regulations.length === 0 ? (
                <span className="text-amber-800">Regulation not set for this batch</span>
              ) : (
                <span className={batch.regulations.length > 1 ? "text-amber-800" : undefined}>
                  Regulation {batch.regulations.join(", ")}
                  {batch.regulations.length > 1 && " (overlapping, check Regulation settings)"}
                </span>
              )}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            {timing
              ? `${formatTime12h(timing.collegeStartTime)} to ${formatTime12h(timing.collegeEndTime)} · ${timing.numberOfPeriods} periods`
              : "Timings not set"}
          </span>
          {!isInherited && (
            <Button variant="outline" size="sm" onClick={onEditTiming}>
              {timing ? "Edit Timings" : "Add Timings"}
            </Button>
          )}
        </div>
      </div>

      {semesters.length > 0 ? (
        <ul className="divide-y overflow-hidden rounded-md border">
          {semesters.map((s) => (
            <li key={s.semester}>
              <SemesterColumnCard
                semester={s.semester}
                year={year}
                semestersInYear={semesters.map((x) => x.semester)}
                duration={s.duration}
                assignments={subjectAssignments.filter(
                  (a) => a.courseId === course.id && a.year === year && a.semester === s.semester
                )}
                onClick={() => onOpenSemesterSubjects(s.semester)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No semesters set up for Year {year}.</p>
      )}
    </section>
  );
}
