"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { OpenElectiveEnrollment } from "@/components/openElectives/OpenElectiveEnrollment";

// Faculty > Open Electives: for a Timetable Incharge - enroll the students of the year you are incharge of.
export default function PanelOpenElectivesPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Electives" description="Enroll students in Open and Professional Elective subjects" />
      <OpenElectiveEnrollment />
    </div>
  );
}
