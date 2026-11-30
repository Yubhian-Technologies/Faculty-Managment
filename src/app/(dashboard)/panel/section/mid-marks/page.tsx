"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { SectionMidMarksReport } from "@/components/exams/SectionMidMarksReport";

// Class in-charge > My Section > Mid Marks: the section's Mid marks once the Exam Cell freezes them, a column per
// subject, with Excel / PDF in the college template.
export default function SectionMidMarksPage() {
  return (
    <div className="max-w-7xl space-y-5">
      <PageHeader title="Section Mid Marks" description="Mid marks of the section you are in charge of, once the Exam Cell freezes them." />
      <SectionMidMarksReport emptyText="No Mid marks have been frozen by the Exam Cell for the sections you are in charge of yet." />
    </div>
  );
}
