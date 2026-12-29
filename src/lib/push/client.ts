"use client";

import { firebaseApp } from "@/lib/firebase/client";

// The browser side of push notifications: asks the person's permission, gets this browser's Firebase Cloud
// Messaging token (through the app's own service worker, public/sw.js, which shows the alerts) and keeps it on the
// server (/api/push/devices). Nothing here runs until the person turns notifications on.

export type PushState =
  | "unsupported" // this browser cannot receive web push
  | "needs-install" // iPhone / iPad: only from the Home Screen app (Share > Add to Home Screen)
  | "not-configured" // the site has no push key yet (NEXT_PUBLIC_FIREBASE_VAPID_KEY)
  | "denied" // the person blocked notifications for this site in the browser
  | "off"
  | "on";

const VAPID_KEY = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ?? "";
const storeKey = (uid: string) => `fms-push:${uid}`;
const REFRESH_MS = 24 * 60 * 60 * 1000;

interface Stored { token: string; deviceId: string; at: number; app?: boolean }

const readStored = (uid: string): Stored | null => {
  try { return JSON.parse(localStorage.getItem(storeKey(uid)) ?? "null") as Stored | null; } catch { return null; }
};
const writeStored = (uid: string, v: Stored | null) => {
  try { if (v) localStorage.setItem(storeKey(uid), JSON.stringify(v)); else localStorage.removeItem(storeKey(uid)); } catch { /* private mode */ }
};

/** This browser's device id on the person's list (null = not on). */
export const thisDeviceId = (uid: string): string | null => readStored(uid)?.deviceId ?? null;

export function platformOf(ua = typeof navigator === "undefined" ? "" : navigator.userAgent): "android" | "ios" | "desktop" {
  if (/Android/i.test(ua)) return "android";
  const touchMac = typeof navigator !== "undefined" && /Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
  if (/iPhone|iPad|iPod/i.test(ua) || touchMac) return "ios";
  return "desktop";
}

export const isStandalone = () =>
  typeof window !== "undefined" &&
  (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

const browserCanPush = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** What this browser can do right now, for this person. */
export function pushState(uid: string): PushState {
  if (typeof window === "undefined") return "unsupported";
  if (platformOf() === "ios" && !isStandalone()) return "needs-install";
  if (!browserCanPush()) return "unsupported";
  if (!VAPID_KEY) return "not-configured";
  if (Notification.permission === "denied") return "denied";
  return Notification.permission === "granted" && readStored(uid) ? "on" : "off";
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  await navigator.serviceWorker.register("/sw.js");
  return navigator.serviceWorker.ready;
}

async function currentToken(): Promise<string> {
  const { getMessaging, getToken, isSupported } = await import("firebase/messaging");
  if (!(await isSupported())) throw new Error("UNSUPPORTED");
  return getToken(getMessaging(firebaseApp), { vapidKey: VAPID_KEY, serviceWorkerRegistration: await registration() });
}

async function sendToken(uid: string, token: string): Promise<void> {
  const res = await fetch("/api/push/devices", {
    method: "POST", headers: { "Content-Type": "application/json" },
    // `app`: alerts come to the Home Screen app (the leadership's Alerts On count, lib/push/adoption.ts).
    body: JSON.stringify({ token, platform: platformOf(), app: isStandalone() }),
  });
  const data = (await res.json().catch(() => ({}))) as { deviceId?: string; error?: string };
  if (!res.ok || !data.deviceId) throw new Error(data.error || "Unable to turn on notifications. Try again.");
  writeStored(uid, { token, deviceId: data.deviceId, at: Date.now(), app: isStandalone() });
}

/** Turns notifications on for this browser (must be called from a tap / click: the browser asks the person). */
export async function turnOnPush(uid: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const state = pushState(uid);
  if (state === "needs-install") return { ok: false, error: "On iPhone, add Vishnu People to the Home Screen first (Share > Add to Home Screen), then open it from there." };
  if (state === "unsupported") return { ok: false, error: "This browser cannot show notifications. Use Chrome, Edge or Firefox." };
  if (state === "not-configured") return { ok: false, error: "Notifications are not set up for this site yet. Contact the administrator." };
  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      return { ok: false, error: "Notifications are blocked for this site. Allow them in the browser's site settings, then try again." };
    }
    await sendToken(uid, await currentToken());
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    return { ok: false, error: msg && !msg.startsWith("Messaging:") && msg !== "UNSUPPORTED" ? msg : "Unable to turn on notifications on this device. Try again." };
  }
}

/** Turns them off for this browser only (other devices keep theirs). */
export async function turnOffPush(uid: string): Promise<void> {
  const stored = readStored(uid);
  writeStored(uid, null);
  try {
    const { getMessaging, deleteToken } = await import("firebase/messaging");
    await deleteToken(getMessaging(firebaseApp));
  } catch { /* the server copy is removed below either way */ }
  if (stored) {
    await fetch("/api/push/devices", {
      method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceId: stored.deviceId }),
    }).catch(() => {});
  }
}

/**
 * On every app load for a person who turned them on: the browser may have changed the token (it does from time to
 * time), so send it again when it differs, or once a day so the device stays on the list.
 */
export async function refreshPush(uid: string): Promise<void> {
  if (pushState(uid) !== "on") return;
  const stored = readStored(uid);
  try {
    const token = await currentToken();
    const appChanged = isStandalone() && !stored?.app;
    if (!stored || token !== stored.token || appChanged || Date.now() - stored.at > REFRESH_MS) await sendToken(uid, token);
  } catch { /* try again on the next load */ }
}

/** Signing out: this device stops getting this person's alerts (called while the session still exists). */
export async function forgetPushOnSignOut(uid: string): Promise<void> {
  if (!readStored(uid)) return;
  await turnOffPush(uid);
}
