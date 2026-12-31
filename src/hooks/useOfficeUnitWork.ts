import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/store/authStore";

export interface OfficeUnitWork { approves: string[]; heads: string[]; libraryModules: string[] }

/** What the signed-in person does for an office unit (the menu and the Home links read the same answer). */
export function useOfficeUnitWork(enabled = true) {
  const uid = useAuthStore((s) => s.user?.uid);
  return useQuery({
    queryKey: ["office-unit-work", uid],
    enabled: !!uid && enabled,
    staleTime: 60_000,
    queryFn: async (): Promise<OfficeUnitWork | null> => {
      const res = await fetch("/api/college/office-units/me");
      return res.ok ? ((await res.json()) as OfficeUnitWork) : null;
    },
  });
}
