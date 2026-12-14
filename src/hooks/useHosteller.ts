"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/store/authStore";

/** Only a hosteller (`hosteller === true`) sees Movie Shows. Not hosteller (or still loading) = hidden, so a day scholar never sees it flash. */
export function useHosteller() {
  const isStudent = useAuthStore((s) => s.user?.role === "STUDENT");
  const { data, isLoading } = useQuery({
    queryKey: ["student", "hosteller"],
    queryFn: async () => {
      const res = await fetch("/api/college/student/me/shows?eligibilityOnly=true", { cache: "no-store" });
      if (!res.ok) return false;
      const json = (await res.json().catch(() => ({}))) as { hosteller?: boolean };
      return json.hosteller === true;
    },
    enabled: isStudent,
    staleTime: 10 * 60_000,
  });
  return { hosteller: isStudent && data === true, loading: isStudent && isLoading };
}
