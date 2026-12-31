"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/shared/PageHeader";
import { CourseYearTimingForm } from "@/components/academics/CourseYearTimingForm";
import { loadTimingRows, type TimingRow } from "@/components/timings/classTimingsData";
import { classYearLabel } from "@/lib/academic/format";

// One set of college hours for a whole year: the College Office picks the departments it applies to.
export default function CollegeOfficeYearTimingPage() {
  return (
    <Suspense>
      <YearTimings />
    </Suspense>
  );
}

function YearTimings() {
  const router = useRouter();
  const { year } = useParams<{ year: string }>();
  const params = useSearchParams();
  const courseName = params.get("course") ?? "";
  const yearNum = Number(year);
  const back = new URLSearchParams(params);
  back.delete("course");
  const backHref = back.toString() ? `/college-office/timings?${back}` : "/college-office/timings";

  const [rows, setRows] = useState<TimingRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    loadTimingRows()
      .then(({ rows: all }) => setRows(all.filter((r) => r.year === yearNum && r.courseName === courseName)))
      .catch(() => setFailed(true));
  }, [yearNum, courseName]);

  // The form opens with the hours of a department that already has them, so they can be adjusted.
  const template = rows?.find((r) => r.status === "SET") ?? rows?.find((r) => r.status === "NOT_SET");
  const label = classYearLabel(yearNum, courseName);

  return (
    <div className="space-y-6">
      <PageHeader backHref={backHref} title={`${label} Timings - All Departments`} description="Set the college hours, periods and breaks once, then choose the departments they apply to." />
      {failed ? (
        <p className="text-sm text-destructive">Unable to load the class timings. Go back and try again.</p>
      ) : !rows ? (
        <div className="h-64 animate-pulse rounded-lg border bg-muted/30" />
      ) : !template ? (
        <p className="text-sm text-muted-foreground">No department has this year yet.</p>
      ) : (
        <CourseYearTimingForm
          departmentId={template.departmentId}
          courseId={template.courseId}
          year={yearNum}
          courseName={courseName}
          yearWideRows={rows}
          onSaved={() => router.push(backHref)}
          onCancel={() => router.push(backHref)}
        />
      )}
    </div>
  );
}
