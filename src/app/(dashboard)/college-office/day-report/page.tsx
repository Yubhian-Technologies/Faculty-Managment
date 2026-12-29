"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { DayReportPanel } from "@/components/students/DayReportPanel";

// College Office > Students > Daily Activity Report: everything done on one day, with Excel and PDF downloads.
export default function CollegeOfficeDayReportPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Daily Activity Report" description="Everything done on one day: fees, certificates, permissions, gate passes, student details changes and leave." />
      <DayReportPanel />
    </div>
  );
}
