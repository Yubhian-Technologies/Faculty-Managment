"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { AttendanceTimingsCard } from "@/components/attendance/AttendanceTimingsCard";

export default function CollegeOfficeStaffTimingsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Staff Check-In and Check-Out"
        description="Set when faculty and staff are expected to check in and out, and how they check themselves in."
      />
      <AttendanceTimingsCard />
    </div>
  );
}
