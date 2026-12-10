"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { OpenElectiveEnrollment } from "@/components/openElectives/OpenElectiveEnrollment";

// HOD > Open Electives: choose which of the department's students take each Open Elective subject.
export default function HodOpenElectivesPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Electives" description="Enroll students in Open and Professional Elective subjects" />
      <OpenElectiveEnrollment />
    </div>
  );
}
