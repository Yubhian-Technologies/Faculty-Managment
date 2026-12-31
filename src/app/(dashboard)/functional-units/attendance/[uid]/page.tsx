"use client";

import { useParams } from "next/navigation";
import { useAuthStore } from "@/store/authStore";
import { PersonMonthlyAttendanceView } from "@/components/attendance/PersonMonthlyAttendanceView";

// A Functional Unit head's view of one member's month (members of the head's own college).
export default function UnitMemberMonthlyAttendancePage() {
  const { uid } = useParams<{ uid: string }>();
  const collegeId = useAuthStore((s) => s.user?.collegeId ?? "");
  return <PersonMonthlyAttendanceView facultyId={uid} backHref="/functional-units/attendance?tab=month" unitCollegeId={collegeId} />;
}
