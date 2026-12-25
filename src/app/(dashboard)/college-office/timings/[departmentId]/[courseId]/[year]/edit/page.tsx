"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/shared/PageHeader";
import { CourseYearTimingForm } from "@/components/academics/CourseYearTimingForm";
import { toast } from "@/hooks/useToast";
import { classYearLabel } from "@/lib/academic/format";
import type { Course } from "@/types";

export default function CollegeOfficeCourseYearTimingPage() {
  const router = useRouter();
  const { departmentId, courseId, year } = useParams<{ departmentId: string; courseId: string; year: string }>();
  const yearNum = Number(year);
  // The list's tab and filters, carried through so Back returns to the same view.
  const query = useSearchParams().toString();
  const listHref = "/college-office/timings";
  const backHref = query ? `${listHref}?${query}` : listHref;

  const [course, setCourse] = useState<Course | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/college/courses?departmentId=${encodeURIComponent(departmentId)}`)
      .then((r) => r.json() as Promise<{ courses: Course[] }>)
      .then((d) => setCourse((d.courses ?? []).find((c) => c.id === courseId) ?? null))
      .catch(() => toast({ variant: "destructive", title: "Unable to load course" }))
      .finally(() => setLoading(false));
  }, [departmentId, courseId]);

  return (
    <div className="max-w-2xl">
      <PageHeader
        title={loading ? "Course Timings" : `${classYearLabel(yearNum, course?.name)} Timings`}
        description="Set the college hours, periods and breaks for this course and year."
      />
      {loading ? (
        <div className="h-64 rounded-lg border bg-muted/30 animate-pulse" />
      ) : (
        <CourseYearTimingForm
          departmentId={departmentId}
          courseId={courseId}
          year={yearNum}
          courseName={course?.name}
          onSaved={() => router.push(backHref)}
          onCancel={() => router.push(backHref)}
          onOpenSource={(dept, source) => router.push(`${listHref}/${dept}/${source}/${yearNum}/edit?${query}`)}
        />
      )}
    </div>
  );
}
