import { collegeFetch } from "@/lib/api/collegeFetch";

// The bell's unread count, cheaply. The live Firestore listener on the whole list was paused (Oct 2026, read cost);
// now the count is ONE count query (`GET /api/college/notifications?count=1`, 1 read) asked:
//  - when the page loads,
//  - when the tab comes back into view (at most once every 30 s),
//  - when a push notification arrives (public/sw.js tells every open tab), and
//  - every 5 minutes while the tab is in view.
// The list itself is fetched only when the bell is opened (hooks/useNotifications.ts). One count per person is
// shared by every component that shows it.

type Handler = (unread: number) => void;

const POLL_MS = 5 * 60_000;
const MIN_GAP_MS = 30_000;

interface Feed { handlers: Set<Handler>; last: number | null; stop: () => void; refresh: (force?: boolean) => void }
const feeds = new Map<string, Feed>();

/** Listeners for "a push arrived" (the drawer reloads its list when open). */
const pushListeners = new Set<() => void>();
export function onPushArrived(fn: () => void): () => void {
  pushListeners.add(fn);
  return () => { pushListeners.delete(fn); };
}

function startFeed(feed: Feed): () => void {
  let lastAt = 0;
  const emit = (n: number) => { feed.last = n; feed.handlers.forEach((h) => h(n)); };
  const ask = async (force = false) => {
    if (!force && Date.now() - lastAt < MIN_GAP_MS) return;
    lastAt = Date.now();
    try {
      const res = await collegeFetch("/api/college/notifications?count=1");
      if (!res.ok) return;
      const data = (await res.json()) as { unread?: number };
      if (typeof data.unread === "number") emit(data.unread);
    } catch { /* non-fatal: the next visit asks again */ }
  };
  feed.refresh = (force) => { void ask(force); };
  if (typeof document === "undefined") return () => {};

  void ask(true);
  const onVisible = () => { if (document.visibilityState === "visible") void ask(); };
  document.addEventListener("visibilitychange", onVisible);
  const timer = setInterval(() => { if (document.visibilityState === "visible") void ask(true); }, POLL_MS);
  const onMessage = (e: MessageEvent) => {
    const data = e.data as { type?: string; link?: string } | null;
    if (data?.type === "fms-push") { void ask(true); pushListeners.forEach((fn) => fn()); }
    if (data?.type === "fms-open" && data.link && data.link.startsWith("/")) window.location.assign(data.link);
  };
  navigator.serviceWorker?.addEventListener("message", onMessage);
  return () => {
    document.removeEventListener("visibilitychange", onVisible);
    clearInterval(timer);
    navigator.serviceWorker?.removeEventListener("message", onMessage);
  };
}

/** Subscribes to this person's unread count; returns the unsubscribe function. */
export function subscribeToUnreadCount(collegeId: string, uid: string, handler: Handler): () => void {
  const key = `${collegeId}/${uid}`;
  let feed = feeds.get(key);
  if (!feed) {
    feed = { handlers: new Set(), last: null, stop: () => {}, refresh: () => {} };
    feeds.set(key, feed);
    feed.stop = startFeed(feed);
  }
  feed.handlers.add(handler);
  if (feed.last !== null) handler(feed.last);
  const owner = feed;
  return () => {
    owner.handlers.delete(handler);
    if (owner.handlers.size === 0) { owner.stop(); feeds.delete(key); }
  };
}

/** Sets the count everyone sees (after marking read here) and asks the server again soon after. */
export function setUnreadCount(collegeId: string, uid: string, unread: number) {
  const feed = feeds.get(`${collegeId}/${uid}`);
  if (!feed) return;
  feed.last = Math.max(0, unread);
  feed.handlers.forEach((h) => h(feed.last as number));
}
