"use client";

import { useEffect, useMemo, useState } from "react";
import { useAuthStore } from "@/store/authStore";
import { collegeFetch } from "@/lib/api/collegeFetch";
import { subscribeToNotifications } from "@/lib/notifications/liveFeed";
import { hidePanelPrompts } from "@/lib/notifications/visibility";
import { useStudentNotices } from "@/hooks/useStudentNotices";
import type { AppNotification } from "@/types";

export function useNotifications() {
  const user = useAuthStore((s) => s.user);
  const selectedCollegeId = useAuthStore((s) => s.selectedCollegeId);
  const [feed, setFeed] = useState<AppNotification[]>([]);
  const [read, setRead] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  // A student's circulars and notices are not stored notifications: they are worked out from what was published.
  const student = useStudentNotices();

  // College-scoped roles carry user.collegeId; GLOBAL roles (FINANCE, PURCHASE_DEPT, MANAGEMENT)
  // need a college picked via CollegeSwitcher.
  const collegeId = user?.collegeId || selectedCollegeId || "";
  const uid = user?.uid ?? "";

  useEffect(() => {
    // Drop the previous user's list so it never shows under a different login.
    setFeed([]);
    setRead(new Set());
    if (!uid || !collegeId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    return subscribeToNotifications(collegeId, uid, (items) => {
      setFeed(items);
      setLoading(false);
    });
  }, [uid, collegeId]);

  // `read` holds ids marked read locally before the live feed echoes the server change back.
  const notifications = useMemo(() => {
    const stored = hidePanelPrompts(user?.role, feed).map((n) => (read.has(n.id) ? { ...n, read: true } : n));
    if (!student.isStudent) return stored;
    const notices = student.notices.map((n) => ({
      id: n.key, collegeId, toUid: uid, type: "DOCUMENT_PUBLISHED", title: n.title, message: n.message, read: n.read, link: n.link, createdAt: new Date(n.publishedAt),
    }) as unknown as AppNotification);
    // Copies stored per student before 28/12/2026 would show the same notice twice.
    return [...notices, ...stored.filter((n) => (n.type as string) !== "DOCUMENT_PUBLISHED")];
  }, [feed, read, user?.role, student.isStudent, student.notices, collegeId, uid]);
  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

  // A read-only person (RESIGNED/RETIRED faculty) can see their notifications but cannot change anything -
  // marking one read is a write the server refuses, so do not pretend it worked (and do not send it).
  const readOnly = user?.readOnlyAccess === true;

  const markRead = async (notificationId: string) => {
    if (readOnly) return;
    if (student.notices.some((n) => n.key === notificationId)) return student.markRead([notificationId]);
    setRead((prev) => new Set(prev).add(notificationId));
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
    await collegeFetch("/api/college/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true }),
    });
  };

  return { notifications, unreadCount, loading: loading || student.loading, markRead, markAllRead };
}
