"use client";

import { LabsWorkspace } from "@/components/labs/LabsWorkspace";
import { LabScheduleScreen } from "@/components/labs/LabScheduleScreen";
import { useAuthStore } from "@/store/authStore";

// Principal / VP / College Admin manage labs for any department; College Office sees the schedule only.
// (The API enforces the same split; this only picks the screen.)
export default function PrincipalLabsPage() {
  const role = useAuthStore((s) => s.user?.role);
  return role === "COLLEGE_OFFICE" ? <LabScheduleScreen /> : <LabsWorkspace />;
}
