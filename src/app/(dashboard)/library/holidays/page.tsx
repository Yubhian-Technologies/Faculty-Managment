"use client";

import { HolidaysView } from "@/components/holidays/HolidaysView";

// Read-only: every holiday of the year.
export default function LibraryHolidaysPage() {
  return <HolidaysView forStaff calendarTab={false} />;
}
