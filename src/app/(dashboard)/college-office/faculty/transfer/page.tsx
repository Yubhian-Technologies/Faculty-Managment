"use client";

import { BackButton } from "@/components/shared/BackButton";
import { FacultyTransferPage } from "@/components/faculty/FacultyTransferPage";

export default function Page() {
  return (
    <div className="space-y-4">
      <BackButton fallbackHref="/college-office/faculty" />
      <FacultyTransferPage />
    </div>
  );
}
