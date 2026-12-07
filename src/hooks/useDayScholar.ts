"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchEligible } from "@/components/gatePasses/api";
import { useAuthStore } from "@/store/authStore";

/** Only a student who is a Day Scholar can use Gate Pass. Not eligible (or still loading) = hidden, so a hosteller never sees it flash. */
export function useDayScholar() {
  const isStudent = useAuthStore((s) => s.user?.role === "STUDENT");
  const { data, isLoading } = useQuery({ queryKey: ["gate-passes", "eligibility"], queryFn: fetchEligible, enabled: isStudent, staleTime: 10 * 60_000 });
  return { eligible: isStudent && data === true, loading: isStudent && isLoading };
}
