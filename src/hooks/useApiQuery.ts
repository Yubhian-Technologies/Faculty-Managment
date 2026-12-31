"use client";

// Shared data for screens, through React Query: one cache entry per GET, so screens that need the same list share one
// request and Back shows it without reading again. A save from this tab marks every entry out of date
// (lib/client/cachedFetch.ts), so a screen never has to remember which lists its write changed.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { API_QUERY_KEY } from "@/lib/client/cachedFetch";
import { useAuthStore } from "@/store/authStore";
import { useWorkContextStore } from "@/store/workContextStore";

export function useApiQuery<T>(url: string, { enabled = true }: { enabled?: boolean } = {}) {
  // Who is asking, and as what: a person working as another role must never see the previous role's answer.
  const uid = useAuthStore((s) => s.user?.uid ?? "");
  const workingAs = useWorkContextStore((s) => JSON.stringify(s.chosen?.[uid] ?? ""));
  const client = useQueryClient();
  const queryKey = [API_QUERY_KEY, uid, workingAs, url];
  const query = useQuery({
    queryKey,
    enabled,
    queryFn: async (): Promise<T> => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Unable to load ${url} (${res.status}).`);
      return res.json() as Promise<T>;
    },
  });
  /** Shows a change at once, before the server has answered. */
  const setData = (change: (old: T) => T) => client.setQueryData<T>(queryKey, (old) => (old === undefined ? old : change(old)));
  return { ...query, setData };
}
