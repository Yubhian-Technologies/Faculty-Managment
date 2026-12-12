"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/theatre/client";
import { useAuthStore } from "@/store/authStore";

/** Only a student the Warden / Deputy Chief Warden appointed as Hostel Representative sees the extra menu entry. */
export function useHostelRepAccess() {
  const isStudent = useAuthStore((s) => s.user?.role === "STUDENT");
  const { data } = useQuery({
    queryKey: ["hostel-rep", "me"],
    queryFn: () => api<{ isRep: boolean }>("/api/college/student/me/hostel-rep?part=me"),
    enabled: isStudent,
    staleTime: 10 * 60_000,
  });
  return { isRep: isStudent && data?.isRep === true };
}
