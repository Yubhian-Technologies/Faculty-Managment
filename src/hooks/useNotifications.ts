"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuthStore } from "@/store/authStore";
import { collegeFetch } from "@/lib/api/collegeFetch";
import { onPushArrived, setUnreadCount, subscribeToUnreadCount } from "@/lib/notifications/liveFeed";
import { hidePanelPrompts } from "@/lib/notifications/visibility";
import { useStudentNotices } from "@/hooks/useStudentNotices";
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
  // A student's circulars and notices are not stored notifications: they are worked out from what was published.
  const student = useStudentNotices();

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
  const notifications = useMemo(() => {
    const stored = hidePanelPrompts(user?.role, feed).map((n) => (read.has(n.id) ? { ...n, read: true } : n));
    if (!student.isStudent) return stored;
    const notices = student.notices.map((n) => ({
      id: n.key, collegeId, toUid: uid, type: "DOCUMENT_PUBLISHED", title: n.title, message: n.message, read: n.read, link: n.link, createdAt: new Date(n.publishedAt),
    }) as unknown as AppNotification);
    // Copies stored per student before 28/12/2026 would show the same notice twice.
    return [...notices, ...stored.filter((n) => (n.type as string) !== "DOCUMENT_PUBLISHED")];
  }, [feed, read, user?.role, student.isStudent, student.notices, collegeId, uid]);
  // Stored alerts: the server's count (while the list is open it can't be below what the list shows); a student's
  // notices are counted from their own list (useStudentNotices), which is always loaded.
  const storedUnreadInList = useMemo(
    () => notifications.filter((n) => !n.read && !student.unread.has(n.id)).length,
    [notifications, student.unread],
  );
  const storedUnread = withList ? Math.max(unread, storedUnreadInList) : unread;
  const unreadCount = storedUnread + student.unreadCount;

  // A read-only person (RESIGNED/RETIRED faculty) can see their notifications but cannot change anything -
  // marking one read is a write the server refuses, so do not pretend it worked (and do not send it).
  const readOnly = user?.readOnlyAccess === true;

  const markRead = async (notificationId: string) => {
    if (readOnly) return;
    if (student.notices.some((n) => n.key === notificationId)) return student.markRead([notificationId]);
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
    if (student.isStudent) await student.markRead([...student.unread]);
    if (student.isStudent && feed.length === 0) return;
    setRead(new Set(feed.map((n) => n.id)));
    if (uid && collegeId) setUnreadCount(collegeId, uid, 0);
    await collegeFetch("/api/college/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true }),
    });
  };

  return { notifications, unreadCount, loading: loading || student.loading, markRead, markAllRead, reload: loadList };
}
