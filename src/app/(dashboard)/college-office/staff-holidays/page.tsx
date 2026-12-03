"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { SummerVacationCard } from "@/components/holidays/SummerVacationCard";

export default function StaffHolidaysPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Staff Holidays" description="Holidays and breaks that apply to staff." />
      <SummerVacationCard />
    </div>
  );
}
