"use client";

import { BackButton } from "@/components/shared/BackButton";
import { StaffTransferPage } from "@/components/supportingStaff/StaffTransferPage";

export default function Page() {
  return (
    <div className="space-y-4">
      <BackButton fallbackHref="/college-office/non-technical-staff" />
      <StaffTransferPage />
    </div>
  );
}
