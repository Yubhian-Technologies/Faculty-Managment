"use client";

import { MidMarksOverview } from "@/components/exams/MidMarksOverview";
import { PageHeader } from "@/components/shared/PageHeader";

export default function ExamCellMidMarksPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Mid Marks"
        description="Mid marks: entry owner and question mapping, by subject and branch."
      />
      <MidMarksOverview />
    </div>
  );
}
