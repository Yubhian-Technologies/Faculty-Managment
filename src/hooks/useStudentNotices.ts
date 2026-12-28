"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/store/authStore";
import { queryClient } from "@/lib/queryClient";
import type { StudentNotice } from "@/lib/studentNotices/rules";

const NONE: StudentNotice[] = [];
const URL = "/api/college/student/me/notices";

/**
 * The signed-in student's circulars and notices, for the bell, the menu badge and the New tags. One request shared by all of
 * them, kept 10 minutes: asked again when the student comes back to the tab after that, or every 15 minutes while the tab is
 * open and visible. Sends nothing for any other role.
 */
export function useStudentNotices() {
  const user = useAuthStore((s) => s.user);
  const isStudent = user?.role === "STUDENT" || user?.role === "CLASS_LEADER";
  const uid = user?.uid ?? "";
  const queryKey = ["student-notices", uid];

  const { data, isLoading } = useQuery({
    queryKey,
    queryFn: async () => {
      const res = await fetch(URL);
      if (!res.ok) throw new Error("Unable to load notices");
      return ((await res.json()) as { notices?: StudentNotice[] }).notices ?? [];
    },
    enabled: isStudent && !!uid,
    staleTime: 10 * 60_000,
    gcTime: 60 * 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: 15 * 60_000,
  }, queryClient);

  const notices = isStudent ? data ?? NONE : NONE;
  const unread = useMemo(() => new Set(notices.filter((n) => !n.read).map((n) => n.key)), [notices]);

  /** Marks these read on screen at once and saves it; what is already read (or not listed) sends nothing. */
  const markRead = async (keys: string[]) => {
    const fresh = keys.filter((k) => unread.has(k));
    if (fresh.length === 0) return;
    queryClient.setQueryData<StudentNotice[]>(queryKey, (list) => list?.map((n) => (fresh.includes(n.key) ? { ...n, read: true } : n)));
    // Not saved: it stays read on this screen and shows as unread again at the next check.
    await fetch(URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keys: fresh }), keepalive: true }).catch(() => undefined);
  };

  return { isStudent, notices, unread, unreadCount: unread.size, loading: isLoading, markRead };
}
