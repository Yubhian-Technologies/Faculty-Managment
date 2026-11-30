"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { PastSemesters } from "@/components/semester/PastSemesters";

export default function PastSemestersPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Past Semesters" description="Finished semesters as they stood: timetable, teaching assignments and teaching load." />
      <PastSemesters />
    </div>
  );
}
