"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/theatre/client";
import { useAuthStore } from "@/store/authStore";

/** Only a hostel student can use Movie Shows. Not eligible (or still loading) = the menu entry stays hidden, so a day scholar never sees it flash. */
export function useMovieShowsAccess() {
  const isStudent = useAuthStore((s) => s.user?.role === "STUDENT");
  const { data } = useQuery({
    queryKey: ["movie-shows", "eligibility"],
    queryFn: () => api<{ eligible: boolean }>("/api/college/student/me/shows/eligibility"),
    enabled: isStudent,
    staleTime: 10 * 60_000,
  });
  return { eligible: isStudent && data?.eligible === true };
}
