"use client";

import { OfferLettersBoard } from "@/components/hiring/OfferLettersBoard";
import { BackButton } from "@/components/shared/BackButton";

export default function CollegeOfficeOffersPage() {
  return (
    <div className="space-y-4">
      <BackButton fallbackHref="/college-office/pipeline" />
      <OfferLettersBoard basePath="/college-office" />
    </div>
  );
}
