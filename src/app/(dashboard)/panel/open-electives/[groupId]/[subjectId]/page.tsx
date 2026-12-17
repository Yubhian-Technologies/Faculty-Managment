"use client";

import { Suspense } from "react";
import { OpenElectiveSubjectStudents } from "@/components/openElectives/OpenElectiveSubjectStudents";

// The students enrolled in one elective subject (opened from its tile on the Electives page).
export default function OpenElectiveSubjectStudentsPage() {
  return (
    <Suspense fallback={null}>
      <OpenElectiveSubjectStudents />
    </Suspense>
  );
}
