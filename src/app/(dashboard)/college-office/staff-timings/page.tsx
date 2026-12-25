"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { AttendanceTimingsCard } from "@/components/attendance/AttendanceTimingsCard";
import { LateDeductionCard } from "@/components/attendance/LateDeductionCard";

export default function CollegeOfficeStaffTimingsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Staff Timings"
        description="Set when faculty and staff are expected to check in and out, and how they check themselves in."
      />
      <AttendanceTimingsCard />
      <LateDeductionCard />
    </div>
  );
}
