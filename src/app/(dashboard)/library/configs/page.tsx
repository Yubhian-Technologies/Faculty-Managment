"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { UnitSettings } from "@/components/officeUnits/UnitSettings";

// The Library unit's configuration (shift timings, who works which shift, Unit Head, leave approval, module access):
// the same panel as Office Units, for the Librarian and a College Admin working as the Library. The API decides who
// may change what. Check-in and check-out follow each person's shift (lib/officeUnits).
export default function LibraryConfigsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Library Configs" />
      <UnitSettings unit="Library" />
    </div>
  );
}
