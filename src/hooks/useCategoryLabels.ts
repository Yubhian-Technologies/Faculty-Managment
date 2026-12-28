import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/store/authStore";
import { categoryLabel } from "@/lib/subjects/categoryDefinitions";

// Names a subject category the same way on every screen: the college's full
// form (Academics > Categories), else the standard name, as "Full Form (CODE)".
// Shared query; while loading, or if it fails, standard names and codes show.
export function useCategoryLabels() {
  const collegeId = useAuthStore((s) => s.user?.collegeId);
  const { data } = useQuery({
    queryKey: ["subject-category-labels", collegeId ?? ""],
    queryFn: async () => {
      const res = await fetch("/api/college/subjects/categories?labelsOnly=1");
      if (!res.ok) throw new Error("Unable to load categories");
      return ((await res.json()) as { labels?: Record<string, string> }).labels ?? {};
    },
    enabled: !!collegeId,
    staleTime: 60_000,
  });
  return useCallback((category?: string, customCategory?: string) => categoryLabel(category, customCategory, data), [data]);
}
