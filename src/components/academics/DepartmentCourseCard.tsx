"use client";

import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { DepartmentChipList } from "@/components/shared/DepartmentChipList";
import { CourseYearRow } from "./CourseYearRow";
import type { CourseYearBatchInfo } from "@/lib/college/courseYearBatch";
import { Pencil, Trash2, GitBranch } from "lucide-react";
import type {
  Course,
  Department,
  CourseYearTiming,
  SubjectSemesterAssignment,
} from "@/types";

interface DepartmentCourseCardProps {
  course: Course;
  department: Department | null;
  parentDepartment: Department | null;
  isSubDepartment: boolean;
  isOwnCourse: boolean;
  scope: { assignedYears: number[]; secondaryDepartments: string[] };
  years: number[];
  timings: CourseYearTiming[];
  // Batch in each year this academic year, and its regulation (null until loaded).
  batchForYear: (year: number) => CourseYearBatchInfo | null;
  subjectAssignments: SubjectSemesterAssignment[];
  onEditCourse: () => void;
  onDeleteCourse: () => void;
  onCustomiseCourse: () => void;
  onRemoveInherited: () => void;
  onEditTiming: (year: number) => void;
  onOpenSemesterSubjects: (course: Course, year: number, semester: number) => void;
}

export function DepartmentCourseCard({
  course,
  department,
  parentDepartment,
  isSubDepartment,
  isOwnCourse,
  scope,
  years,
  timings,
  batchForYear,
  subjectAssignments,
  onEditCourse,
  onDeleteCourse,
  onCustomiseCourse,
  onRemoveInherited,
  onEditTiming,
  onOpenSemesterSubjects,
}: DepartmentCourseCardProps) {
  const isInherited = isSubDepartment && !isOwnCourse;

  const totalCourseSubjects = useMemo(() => {
    return subjectAssignments.filter((a) => a.courseId === course.id).length;
  }, [subjectAssignments, course.id]);

  return (
    <Card className="w-full overflow-hidden">
      <CardHeader className="border-b p-4 sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div className="min-w-0 space-y-1">
            <h3 className="text-lg font-semibold tracking-tight text-foreground">{course.name}</h3>
            <p className="text-xs text-muted-foreground">
              {[
                course.code,
                `${course.durationYears}-year programme`,
                `${totalCourseSubjects} ${totalCourseSubjects === 1 ? "subject" : "subjects"}`,
                years.length > 0 && years.length < course.durationYears ? `Runs Years ${years.join(", ")} here` : "",
                isSubDepartment ? (isOwnCourse ? `Managed by ${department?.name}` : `Shared from ${parentDepartment?.name}`) : "",
              ].filter(Boolean).join(" · ")}
            </p>

            {scope.secondaryDepartments.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-muted-foreground">Cross-listed with</span>
                <DepartmentChipList names={scope.secondaryDepartments} />
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-start">
            {isSubDepartment && !isOwnCourse ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  disabled={!course.catalogId}
                  title={
                    course.catalogId
                      ? `Manage this course in ${department?.name} independently`
                      : "This course predates the catalog system and can't be customised"
                  }
                  onClick={onCustomiseCourse}
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  <span>Customise</span>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-destructive"
                  disabled={!course.catalogId}
                  title={
                    course.catalogId
                      ? `Remove from ${department?.name} only`
                      : "This course predates the catalog system and can't be removed here"
                  }
                  onClick={onRemoveInherited}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  title="Edit course details"
                  onClick={onEditCourse}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-destructive"
                  title="Delete course"
                  aria-label="Delete course"
                  onClick={onDeleteCourse}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="divide-y p-0">
        {years.length === 0 ? (
          <div className="p-6 text-center">
            <p className="text-sm font-medium text-foreground">No years assigned to this department</p>
            <p className="mt-1 text-xs text-muted-foreground">Set the years taught in this department&apos;s course scope.</p>
          </div>
        ) : (
          years.map((y) => (
            <CourseYearRow
              key={y}
              course={course}
              year={y}
              timing={timings.find((t) => t.courseId === course.id && t.year === y)}
              batch={batchForYear(y)}
              subjectAssignments={subjectAssignments}
              isInherited={isInherited}
              onEditTiming={() => onEditTiming(y)}
              onOpenSemesterSubjects={(semester) => onOpenSemesterSubjects(course, y, semester)}
            />
          ))
        )}
      </CardContent>
    </Card>
  );
}
