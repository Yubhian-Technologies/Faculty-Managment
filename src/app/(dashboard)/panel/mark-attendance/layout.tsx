import type { ReactNode } from "react";

// Mark Attendance is part of the one Vishnu People app (src/app/manifest.ts, with a Mark Attendance shortcut); the
// app opens it with no internet (public/sw.js). Phones that added the old separate "Attendance" app keep it:
// public/mark-attendance.webmanifest stays for them.
export default function MarkAttendanceLayout({ children }: { children: ReactNode }) {
  return children;
}
