/* Vishnu People - service worker: lets Mark Attendance open with no internet.
 *
 * Only these requests are handled; everything else (every /api call, every other page) goes to the network
 * exactly as without a service worker:
 *  - the app's start page "/" (network; with no network, a short page with a link to Mark Attendance);
 *  - the Mark Attendance page itself: network first (always the latest when online), and a copy kept so the page
 *    opens from it when there is no network;
 *  - the app's built files under /_next/static/ (names change with every release, so a copy never goes stale):
 *    from the copy when present, else the network (and kept);
 *  - the face models under /models/ (attendance check-in, 6.7 MB): from the copy when present, else the network
 *    (and kept) - so a phone downloads them once, not on every check-in. Bump MODEL_CACHE when they change.
 * The page's data (classes, student lists, the queue) is kept by the page itself (offlineDayCache / offline queue).
 *
 * It also shows the app's push notifications (lib/push/send.ts sends them through Firebase Cloud Messaging as data
 * only): "push" shows the alert, a tap opens its page (an open Vishnu People tab is reused), and every open tab is
 * told so the bell's count refreshes (hooks/useNotifications.ts).
 * On localhost (npm run dev) built files are never kept - their names do not change there between edits.
 */
const PAGE_CACHE = "fms-pages-v1";
const STATIC_CACHE = "fms-static-v1";
const MODEL_CACHE = "fms-models-v1";
const OFFLINE_PAGES = ["/panel/mark-attendance"];
const STATIC_LIMIT = 600;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keep = new Set([PAGE_CACHE, STATIC_CACHE, MODEL_CACHE]);
    for (const name of await caches.keys()) if (name.startsWith("fms-") && !keep.has(name)) await caches.delete(name);
    await self.clients.claim();
  })());
});

const DEV = self.location.hostname === "localhost" || self.location.hostname === "127.0.0.1";

const isOfflinePage = (url) => OFFLINE_PAGES.includes(url.pathname.replace(/\/$/, ""));

async function trimStatic() {
  const cache = await caches.open(STATIC_CACHE);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - STATIC_LIMIT; i++) await cache.delete(keys[i]);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (DEV) return;

  // The Mark Attendance page (a full page load, not a client-side data request).
  if (req.mode === "navigate" && isOfflinePage(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(PAGE_CACHE);
      try {
        const res = await fetch(req);
        // Keep only a real page (not a redirect to sign in, not an error).
        if (res.ok && !res.redirected && (res.headers.get("content-type") || "").includes("text/html")) {
          await cache.put(url.pathname, res.clone());
        }
        return res;
      } catch {
        const copy = await cache.match(url.pathname);
        if (copy) return copy;
        return new Response(
          "<!doctype html><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>No Internet</title>" +
          "<body style='font-family:system-ui;padding:24px;line-height:1.5'><h2>No internet connection</h2>" +
          "<p>Mark Attendance has not been opened on this phone with internet yet. Open it once with internet; after that it opens without a connection.</p></body>",
          { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
        );
      }
    })());
    return;
  }

  // The Home Screen app opening with no internet (it starts at "/", src/app/manifest.ts): instead of the browser's
  // error page, a short page that opens Mark Attendance from its kept copy. Online it is the network, untouched.
  if (req.mode === "navigate" && url.pathname === "/") {
    event.respondWith(fetch(req).catch(async () => {
      const cache = await caches.open(PAGE_CACHE);
      const kept = !!(await cache.match(OFFLINE_PAGES[0]));
      return new Response(
        "<!doctype html><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>No Internet</title>" +
        "<body style='font-family:system-ui;padding:24px;line-height:1.5'><h2>No internet connection</h2>" +
        (kept
          ? "<p>Vishnu People needs the internet. Mark Attendance works without it.</p>" +
            "<p><a href='/panel/mark-attendance' style='display:inline-block;padding:10px 16px;border-radius:6px;background:#1d4ed8;color:#fff;text-decoration:none'>Open Mark Attendance</a></p>"
          : "<p>Vishnu People needs the internet. Connect and open it again.</p>") +
        "</body>",
        { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }));
    return;
  }

  // Face models: kept once, served from the copy.
  if (url.pathname.startsWith("/models/")) {
    event.respondWith((async () => {
      const cache = await caches.open(MODEL_CACHE);
      const copy = await cache.match(url.pathname);
      if (copy) return copy;
      const res = await fetch(req);
      if (res.ok) await cache.put(url.pathname, res.clone());
      return res;
    })());
    return;
  }

  // Built app files: names are unique per release.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith((async () => {
      const cache = await caches.open(STATIC_CACHE);
      const copy = await cache.match(req);
      if (copy) return copy;
      const res = await fetch(req);
      if (res.ok) { await cache.put(req, res.clone()); trimStatic(); }
      return res;
    })());
  }
});

// ── push notifications ────────────────────────────────────────────────────────────────────────────────────────
self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = {}; }
  // FCM data messages arrive as { data: {...} }; a notification message (not sent by the app) as { notification }.
  const d = payload.data || {};
  const n = payload.notification || {};
  const title = d.title || n.title || "Vishnu People";
  const options = {
    body: d.body || n.body || "",
    icon: "/icons/app-192.png",
    tag: d.tag || undefined,
    renotify: !!d.tag,
    requireInteraction: d.urgent === "1",
    data: { link: d.link || "/" },
  };
  event.waitUntil((async () => {
    // A phone must show something for every push (browsers withdraw the permission otherwise), so always show it.
    await self.registration.showNotification(title, options);
    const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const tab of tabs) tab.postMessage({ type: "fms-push", alertType: d.type || "" });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || "/";
  const target = new URL(link, self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const tab = tabs.find((t) => new URL(t.url).origin === self.location.origin);
    if (tab) {
      await tab.focus();
      if ("navigate" in tab) { try { await tab.navigate(target.href); return; } catch { /* not controlled yet */ } }
      tab.postMessage({ type: "fms-open", link: target.pathname + target.search });
      return;
    }
    await self.clients.openWindow(target.href);
  })());
});
