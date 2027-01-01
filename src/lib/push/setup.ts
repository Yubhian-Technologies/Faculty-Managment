import type { PushState } from "@/lib/push/client";

// "Set Up Vishnu People on This Device" (components/notifications/DeviceSetup.tsx): add the site to the Home Screen,
// turn on notifications and - for logins that check in - allow location, worked out from what this browser can do. Pure, so the rules are tested
// (setup.test.ts); the browser facts come from lib/push/install.ts and lib/push/client.ts.

export type SetupPlatform = "android" | "ios" | "desktop";

export interface DeviceFacts {
  platform: SetupPlatform;
  /** Running as the Home Screen app now. */
  standalone: boolean;
  /** This browser has added it before (the `appinstalled` event, or "Already Added" on iPhone). */
  added: boolean;
  /** The browser offered its own install box (Android / desktop Chrome and Edge). */
  canPrompt: boolean;
  /** iPhone / iPad: Safari (can add to the Home Screen) or another app's browser (cannot). */
  iosBrowser: "safari" | "other";
  push: PushState;
  /** This login checks in (faculty, staff, HOD, Principal ...): the location step is shown. */
  needsLocation?: boolean;
  /** The browser's location permission for this site (lib/push/install.ts `locationState`). */
  location?: LocationState;
}

/** "granted" also when a location was read here before (iPhone reports "prompt" while Safari is set to Ask). */
export type LocationState = "granted" | "prompt" | "denied" | "unsupported";

export type InstallStep =
  | "done" // running from the Home Screen icon, or added already
  | "prompt" // one tap: the browser's own install box
  | "ios-steps" // iPhone Safari: Share > Add to Home Screen > Add
  | "open-safari" // iPhone in Chrome / Gmail / WhatsApp ...: only Safari can add it
  | "manual"; // Android with no install box yet: the browser menu > Add to Home screen

export type PushStep =
  | "done"
  | "ready" // one tap: Turn On
  | "after-install" // iPhone: only inside the Home Screen app
  | "blocked" // denied in the browser: how to allow it
  | "unavailable"; // this browser / site cannot (unsupported, not configured)

export type LocationStep =
  | "skip" // this login does not check in
  | "done"
  | "ready" // one tap: Allow (the browser asks)
  | "blocked" // denied: how to allow it on this phone / computer
  | "unavailable"; // this browser has no location

export interface SetupSteps {
  install: InstallStep;
  /** A computer does not need the app: step 1 is offered but never holds the card open. */
  installOptional: boolean;
  push: PushStep;
  location: LocationStep;
  /** Nothing left to do on this device. */
  complete: boolean;
}

export function setupSteps(f: DeviceFacts): SetupSteps {
  const install: InstallStep = f.standalone || f.added
    ? "done"
    : f.canPrompt
      ? "prompt"
      : f.platform === "ios"
        ? (f.iosBrowser === "safari" ? "ios-steps" : "open-safari")
        : "manual";
  const push: PushStep = f.push === "on"
    ? "done"
    : f.push === "off"
      ? "ready"
      : f.push === "needs-install"
        ? "after-install"
        : f.push === "denied" ? "blocked" : "unavailable";
  const installOptional = f.platform === "desktop";
  const installDone = install === "done" || installOptional;
  // Notifications this browser can never get (unsupported / not set up) do not keep the card open.
  const pushDone = push === "done" || push === "unavailable";
  const location: LocationStep = !f.needsLocation
    ? "skip"
    : f.location === "granted"
      ? "done"
      : f.location === "denied" ? "blocked" : f.location === "unsupported" ? "unavailable" : "ready";
  const locationDone = location !== "ready" && location !== "blocked";
  return { install, installOptional, push, location, complete: installDone && pushDone && locationDone };
}

// ── when the card shows by itself ────────────────────────────────────────────────────────────────────────────
export const SETUP_SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;
export const SETUP_MAX_LATERS = 3;

export interface SetupMemory { laters?: number; lastLaterAt?: number }

/** Roles that get the card: every login, students included. */
export const isSetupRole = (role: string | undefined) => !!role;

/** Logins that check in with their location (the check-in routes' roles; COLLEGE_ADMIN / DIRECTOR /
 * DEPARTMENT_OFFICE are normalized to PRINCIPAL / HOD at sign-in and listed in case a raw role is seen). */
const CHECK_IN_ROLES = new Set([
  "PANEL_MEMBER", "SPECIAL_FACULTY", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF",
  "COLLEGE_OFFICE", "EXAM_CELL", "LIBRARY", "T_AND_P", "COLLEGE_ADMIN", "DIRECTOR", "DEPARTMENT_OFFICE",
]);
export const isCheckInRole = (role: string | undefined) => !!role && CHECK_IN_ROLES.has(role);

/** What the alerts are about, in the card's wording. */
export const setupAlertsText = (role: string | undefined) =>
  role === "STUDENT"
    ? "class change, exam fee, permission, gate pass and other alerts"
    : "leave, permission, substitute and class alerts";

/**
 * Shows by itself on a device until it is set up: not again for 3 days after "Later", and never by itself after 3
 * Laters (it stays in Bell > Settings and the Settings menu as Set Up This Device).
 */
export function shouldShowSetup(steps: SetupSteps, memory: SetupMemory, now: number): boolean {
  if (steps.complete) return false;
  const laters = memory.laters ?? 0;
  if (laters >= SETUP_MAX_LATERS) return false;
  return !memory.lastLaterAt || now - memory.lastLaterAt >= SETUP_SNOOZE_MS;
}

export const afterLater = (memory: SetupMemory, now: number): SetupMemory => ({ laters: (memory.laters ?? 0) + 1, lastLaterAt: now });

/** iPhone: Safari, not Chrome / Firefox / Edge / an app's own browser (Gmail, WhatsApp, Instagram ...). */
export function iosBrowserOf(ua: string): "safari" | "other" {
  if (/CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|FBAN|FBAV|Instagram|Line\/|WhatsApp|GmailApp|wv\)/i.test(ua)) return "other";
  return /Safari\//i.test(ua) ? "safari" : "other";
}
