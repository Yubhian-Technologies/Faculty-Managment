"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { OfficeUnitsCard } from "@/components/attendance/OfficeUnitsCard";

export default function CollegeOfficeOfficeUnitsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Office Units" description="The office sections (Exam Cell, IQAC, Accounts ...) your non-technical supporting staff belong to." />
      <OfficeUnitsCard />
    </div>
  );
}
