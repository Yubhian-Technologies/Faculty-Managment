"use client";

import { CollegeReport } from "@/components/gatePasses/CollegeReport";
import { PageHeader } from "@/components/shared/PageHeader";

// Principal / Vice Principal > Gate Passes: the college-wide report (also a tab of the Students page).
export default function PrincipalGatePassesPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Gate Passes" description="Day Scholars' gate passes across the college (view only)" />
      <CollegeReport />
    </div>
  );
}
