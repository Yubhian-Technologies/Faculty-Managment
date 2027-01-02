"use client";

import { BackButton } from "@/components/shared/BackButton";
import { OfficeOnlyFacultyPage } from "@/components/faculty/OfficeOnlyFacultyPage";

// College Office > Faculty > Office-Only Faculty (button on the Faculty page; lib/faculty/officeOnly.ts).
export default function CollegeOfficeOfficeOnlyFacultyPage() {
  return (
    <div className="space-y-4">
      <BackButton fallbackHref="/college-office/faculty" />
      <OfficeOnlyFacultyPage />
    </div>
  );
}
