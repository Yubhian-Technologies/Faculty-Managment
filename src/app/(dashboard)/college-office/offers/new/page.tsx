"use client";

import { NewOfferLetterForm } from "@/components/hiring/NewOfferLetterForm";
import { BackButton } from "@/components/shared/BackButton";

export default function NewCollegeOfficeOfferLetterPage() {
  return (
    <div className="space-y-4">
      <BackButton fallbackHref="/college-office/offers" />
      <NewOfferLetterForm doneHref="/college-office/documents" />
    </div>
  );
}
