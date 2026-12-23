"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { OpenElectiveEnrollment } from "@/components/openElectives/OpenElectiveEnrollment";
import { ProgrammeClasses } from "@/components/programmes/ProgrammeClasses";

// Faculty > Open Electives: for a Timetable Incharge - enroll the students of the year you are incharge of.
export default function PanelOpenElectivesPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Electives" description="Enroll students in Open and Professional Elective, Honors and Minor subjects" />
      <OpenElectiveEnrollment />
      <h2 className="border-t pt-4 text-base font-semibold">Honors And Minors</h2>
      <ProgrammeClasses />
    </div>
  );
}
