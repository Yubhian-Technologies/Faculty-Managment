"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/shared/PageHeader";
import { CourseYearTimingForm } from "@/components/academics/CourseYearTimingForm";
import { toast } from "@/hooks/useToast";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { classYearLabel } from "@/lib/academic/format";
import type { Course, Department } from "@/types";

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
  const [departments, setDepartments] = useState<Department[]>([]);
  const departmentName = (id: string) => departments.find((d) => d.id === id)?.name;

  useEffect(() => {
    // Names only; the form works without them.
    fetchDepartments()
      .then((r) => r.json() as Promise<{ departments?: Department[] }>)
      .then((d) => setDepartments(d.departments ?? []))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    fetch(`/api/college/courses?departmentId=${encodeURIComponent(departmentId)}`)
      .then((r) => r.json() as Promise<{ courses: Course[] }>)
      .then((d) => setCourse((d.courses ?? []).find((c) => c.id === courseId) ?? null))
      .catch(() => toast({ variant: "destructive", title: "Unable to load the course." }))
      .finally(() => setLoading(false));
  }, [departmentId, courseId]);

  return (
    <div className="space-y-6">
      <PageHeader
        backHref={backHref}
        title={loading ? "Course Timings" : `${classYearLabel(yearNum, course?.name)} Timings`}
        description={departmentName(departmentId) ? `${departmentName(departmentId)}: college hours, periods, breaks and semester dates.` : "College hours, periods, breaks and semester dates."}
      />
      {loading ? (
        <div className="h-64 rounded-lg border bg-muted/30 animate-pulse" />
      ) : (
        <CourseYearTimingForm
          departmentId={departmentId}
          courseId={courseId}
          year={yearNum}
          courseName={course?.name}
          departmentName={departmentName}
          onSaved={() => router.push(backHref)}
          onCancel={() => router.push(backHref)}
          onOpenSource={(dept, source) => router.push(`${listHref}/${dept}/${source}/${yearNum}/edit?${query}`)}
        />
      )}
    </div>
  );
}
