"use client";

import { isStandalone, platformOf, pushState } from "@/lib/push/client";
import { iosBrowserOf, isCheckInRole, type DeviceFacts, type LocationState } from "@/lib/push/setup";

export { isStandalone };

// Adding Vishnu People to the Home Screen. Android / desktop Chrome and Edge offer their own install box through the
// `beforeinstallprompt` event, which fires ONCE, early, on the page load - so it is caught here as soon as this module
// loads (imported by app/providers.tsx) and kept for the setup card. iPhone has no such box: the card shows the steps.

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const ADDED_KEY = "fms-app-added";
let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());

const markAdded = () => { try { localStorage.setItem(ADDED_KEY, "1"); } catch { /* private mode */ } };
const wasAdded = () => { try { return localStorage.getItem(ADDED_KEY) === "1"; } catch { return false; } };

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as InstallPromptEvent; changed(); });
  window.addEventListener("appinstalled", () => { deferred = null; markAdded(); changed(); });
  // Opened from the Home Screen icon: this browser has the app (Android shares this storage with Chrome).
  if (isStandalone()) markAdded();
}

/** Called when the install box / the setup card's state may have changed. */
export function onInstallChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** iPhone: "Already Added" - Safari cannot see the Home Screen, so the person says so. */
export function markAppAdded(): void { markAdded(); changed(); }

/** The browser's own install box (from a tap). True when the person added it. */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = null;
  await e.prompt();
  const { outcome } = await e.userChoice.catch(() => ({ outcome: "dismissed" as const }));
  if (outcome === "accepted") markAdded();
  changed();
  return outcome === "accepted";
}

// ── location (check-in needs it) ─────────────────────────────────────────────────────────────────────────────
// The Permissions API answers "granted" / "prompt" / "denied"; iPhone says "prompt" while Safari is set to Ask even
// after the person allowed it, so a location read here once is remembered (`fms-location-ok`) and counts as allowed
// until the browser says "denied".
const LOCATION_KEY = "fms-location-ok";
const locationRead = () => { try { return localStorage.getItem(LOCATION_KEY) === "1"; } catch { return false; } };
const markLocationRead = () => { try { localStorage.setItem(LOCATION_KEY, "1"); } catch { /* private mode */ } };
let permission: "granted" | "prompt" | "denied" | null = null;
let watching = false;

function locationState(): LocationState {
  if (typeof navigator === "undefined" || !navigator.geolocation) return "unsupported";
  if (permission === "denied") return "denied";
  return permission === "granted" || locationRead() ? "granted" : "prompt";
}

/** Reads the browser's permission (no prompt) and follows its changes; the setup card refreshes on each. */
export async function refreshLocationPermission(): Promise<void> {
  try {
    const status = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
    if (!status) return;
    permission = status.state;
    if (!watching) {
      watching = true;
      status.addEventListener("change", () => { permission = status.state; changed(); });
    }
  } catch { /* no Permissions API: the remembered read decides */ }
}

export type LocationAsk = { ok: true } | { ok: false; reason: "denied" | "off" | "unsupported" };

/** From a tap: reads the location once, so the browser asks for permission. */
export function requestLocation(): Promise<LocationAsk> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve({ ok: false, reason: "unsupported" });
    navigator.geolocation.getCurrentPosition(
      () => { markLocationRead(); permission = "granted"; changed(); resolve({ ok: true }); },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) { permission = "denied"; changed(); resolve({ ok: false, reason: "denied" }); }
        // Allowed, but the phone's location is off (or no fix yet): the site itself is allowed.
        else { markLocationRead(); changed(); resolve({ ok: false, reason: "off" }); }
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  });
}

/** Everything setupSteps needs about this browser, for this person. */
export function deviceFacts(uid: string, role?: string): DeviceFacts {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  return {
    platform: platformOf(ua),
    standalone: isStandalone(),
    added: wasAdded(),
    canPrompt: !!deferred,
    iosBrowser: iosBrowserOf(ua),
    push: pushState(uid),
    needsLocation: isCheckInRole(role),
    location: locationState(),
  };
}

// ── opening the setup card from anywhere (Bell > Settings, the Settings menu, Mark Attendance) ────────────────
export const OPEN_SETUP_EVENT = "fms-device-setup";
export function openDeviceSetup(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(OPEN_SETUP_EVENT));
}
