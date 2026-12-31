"use client";

import { Suspense } from "react";
import { OfficeUnitsCard } from "@/components/attendance/OfficeUnitsCard";

export default function CollegeOfficeOfficeUnitsPage() {
  // useSearchParams (the open unit) needs a Suspense boundary.
  return (
    <Suspense>
      <OfficeUnitsCard />
    </Suspense>
  );
}
