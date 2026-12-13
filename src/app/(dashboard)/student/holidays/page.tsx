"use client";

import { HolidaysView } from "@/components/holidays/HolidaysView";

// A student sees their own holidays: the whole college's, and any given to their year / branch only (the server
// leaves out the ones for other classes - api/college/holidays GET).
export default function StudentHolidaysPage() {
  return <HolidaysView calendarTab={false} />;
}
