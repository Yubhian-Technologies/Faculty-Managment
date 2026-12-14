"use client";

import { HolidaysView } from "@/components/holidays/HolidaysView";

// Read-only Holidays for faculty: every holiday of the year, with the years / branches each is for.
export default function StaffHolidaysPage() {
  return <HolidaysView forStaff calendarTab={false} />;
}
