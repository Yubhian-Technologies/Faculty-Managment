"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { SemesterPromotionPanel } from "@/components/students/SemesterPromotionPanel";

export default function SemesterPromotionPage() {
  return (
    <div className="space-y-6">
      <PageHeader backHref="/college-office/students" title="Semester Promotion" description="Move the students who completed a semester to the next one. Detained and discontinued students are not promoted." />
      <SemesterPromotionPanel />
    </div>
  );
}
