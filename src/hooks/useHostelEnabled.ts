"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/theatre/client";
import { useAuthStore } from "@/store/authStore";

/** Hostel is on only for the colleges that have it. Off (or still loading) = every hostel menu entry stays hidden. */
export function useHostelEnabled() {
  const signedIn = useAuthStore((s) => !!s.user);
  const { data } = useQuery({
    queryKey: ["hostel", "enabled"],
    queryFn: () => api<{ enabled: boolean }>("/api/hostel/enabled"),
    enabled: signedIn,
    staleTime: 10 * 60_000,
  });
  return { hostelEnabled: signedIn && data?.enabled === true };
}
