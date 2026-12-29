"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuthStore } from "@/store/authStore";
import { collegeFetch } from "@/lib/api/collegeFetch";
import { onPushArrived, setUnreadCount, subscribeToUnreadCount } from "@/lib/notifications/liveFeed";
import { hidePanelPrompts } from "@/lib/notifications/visibility";
import type { AppNotification } from "@/types";

/**
 * The bell. `unreadCount` is the cheap shared count (lib/notifications/liveFeed.ts); the list is fetched only while
 * `withList` is true (the drawer is open), and again when a push arrives while it is open.
 */
export function useNotifications({ withList = false }: { withList?: boolean } = {}) {
  const user = useAuthStore((s) => s.user);
  const selectedCollegeId = useAuthStore((s) => s.selectedCollegeId);
  const [feed, setFeed] = useState<AppNotification[]>([]);
  const [read, setRead] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [unread, setUnread] = useState(0);

  // College-scoped roles carry user.collegeId; GLOBAL roles (FINANCE, PURCHASE_DEPT, MANAGEMENT)
  // need a college picked via CollegeSwitcher.
  const collegeId = user?.collegeId || selectedCollegeId || "";
  const uid = user?.uid ?? "";

  useEffect(() => {
    setUnread(0);
    if (!uid || !collegeId) return;
    return subscribeToUnreadCount(collegeId, uid, setUnread);
  }, [uid, collegeId]);

  const loadList = useCallback(async () => {
    if (!uid || !collegeId) return;
    setLoading(true);
    try {
      const res = await collegeFetch("/api/college/notifications");
      if (res.ok) {
        const data = (await res.json()) as { notifications?: AppNotification[] };
        setFeed(data.notifications ?? []);
        setRead(new Set());
      }
    } catch { /* non-fatal */ } finally {
      setLoading(false);
    }
  }, [uid, collegeId]);

  useEffect(() => {
    // Drop the previous user's list so it never shows under a different login.
    setFeed([]);
    setRead(new Set());
    if (!withList) return;
    void loadList();
    return onPushArrived(() => { void loadList(); });
  }, [withList, loadList]);

  // `read` holds ids marked read here before the list is fetched again.
  const notifications = useMemo(
    () => hidePanelPrompts(user?.role, feed).map((n) => (read.has(n.id) ? { ...n, read: true } : n)),
    [feed, read, user?.role],
  );
  // The count comes from the server; while the list is open it can't be below what the list shows.
  const unreadInList = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);
  const unreadCount = withList ? Math.max(unread, unreadInList) : unread;

  // A read-only person (RESIGNED/RETIRED faculty) can see their notifications but cannot change anything -
  // marking one read is a write the server refuses, so do not pretend it worked (and do not send it).
  const readOnly = user?.readOnlyAccess === true;

  const markRead = async (notificationId: string) => {
    if (readOnly) return;
    setRead((prev) => new Set(prev).add(notificationId));
    if (uid && collegeId) setUnreadCount(collegeId, uid, unread - 1);
    await collegeFetch("/api/college/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: notificationId }),
    });
  };

  const markAllRead = async () => {
    if (readOnly) return;
    setRead(new Set(feed.map((n) => n.id)));
    if (uid && collegeId) setUnreadCount(collegeId, uid, 0);
    await collegeFetch("/api/college/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true }),
    });
  };

  return { notifications, unreadCount, loading, markRead, markAllRead, reload: loadList };
}
