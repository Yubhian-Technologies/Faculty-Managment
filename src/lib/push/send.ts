import type { Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import { shouldPush, URGENT_TYPES, type PushPrefs } from "@/lib/push/groups";

// Phone / computer push notifications (Firebase Cloud Messaging, web push).
//
// Every in-app alert written through lib/notify.ts (notify, batchNotify) and the workflow alerts
// (lib/notifications/workflowNotifications.ts) is also pushed (through lib/push/hook.ts) to the person's devices, so a feature never sends a
// push itself. Devices live in `pushDevices/{uid}` (top level: a person's phone is the same whichever college the
// alert is for), written only by /api/push/devices. Sending happens after the response (queuePushAfterResponse), never slows a
// request and never fails one: every error here is swallowed.

export const PUSH_DEVICES = "pushDevices";
export const MAX_DEVICES = 10;

export interface PushDevice {
  token: string;
  /** "android" | "ios" | "desktop" | "other" - shown on the settings screen. */
  platform: string;
  /** Turned on inside the Home Screen app (lib/push/adoption.ts counts it). */
  app?: boolean;
  addedAt: string;
  lastSeenAt: string;
}

export interface PushDevicesDoc {
  uid: string;
  devices?: Record<string, PushDevice>;
  prefs?: PushPrefs;
  updatedAt?: string;
}

export interface PushItem {
  uid: string;
  collegeId: string;
  type: string;
  title: string;
  message: string;
  link?: string | null;
  /** The notification's id: a later alert with the same tag replaces the earlier one on the device. */
  tag?: string;
}

/** The device id inside the doc: a short hash of the token (tokens are long and may hold characters field paths dislike). */
export async function deviceIdOf(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(token);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ── per-instance cache of the devices docs (a notifyRole loop reads each person once a minute at most) ──────────
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; doc: PushDevicesDoc | null }>();
const cacheOn = () => process.env.NODE_ENV !== "test" && !process.env.FIRESTORE_EMULATOR_HOST;
export function forgetPushDevices(uid?: string) {
  if (uid) cache.delete(uid); else cache.clear();
}

async function loadDocs(db: Firestore, uids: string[]): Promise<Map<string, PushDevicesDoc | null>> {
  const out = new Map<string, PushDevicesDoc | null>();
  const missing: string[] = [];
  const now = Date.now();
  for (const uid of uids) {
    const hit = cacheOn() ? cache.get(uid) : undefined;
    if (hit && now - hit.at < CACHE_MS) out.set(uid, hit.doc);
    else missing.push(uid);
  }
  const col = db.collection(PUSH_DEVICES);
  for (let i = 0; i < missing.length; i += 100) {
    const chunk = missing.slice(i, i + 100);
    const snaps = await db.getAll(...chunk.map((uid) => col.doc(uid)));
    snaps.forEach((s, k) => {
      const doc = s.exists ? (s.data() as PushDevicesDoc) : null;
      out.set(chunk[k], doc);
      if (cacheOn()) cache.set(chunk[k], { at: now, doc });
    });
  }
  return out;
}

async function getMessagingLazy() {
  const { getAdminMessaging } = await import("@/lib/firebase/admin");
  return getAdminMessaging();
}

/** Errors that mean the token is dead (app uninstalled, permission withdrawn, signed out elsewhere). */
const DEAD_TOKEN = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);

export interface WebPushMessage {
  token: string;
  data: Record<string, string>;
  webpush: { headers: Record<string, string> };
}
export interface Messenger {
  sendEach(messages: WebPushMessage[]): Promise<{ responses: { success: boolean; error?: { code?: string } }[] }>;
}

/** Builds the messages for these alerts (pure apart from the docs passed in). */
export function buildMessages(items: PushItem[], docs: Map<string, PushDevicesDoc | null>, now: Date, force = false) {
  const messages: (WebPushMessage & { uid: string; deviceId: string })[] = [];
  for (const it of items) {
    const doc = docs.get(it.uid);
    const devices = Object.entries(doc?.devices ?? {});
    if (!devices.length || (!force && !shouldPush(doc?.prefs, it.type, now))) continue;
    const urgent = URGENT_TYPES.has(it.type);
    for (const [deviceId, d] of devices) {
      if (!d?.token) continue;
      messages.push({
        uid: it.uid, deviceId, token: d.token,
        // Data only: the service worker (public/sw.js) shows it, so it looks the same on every browser.
        data: {
          title: it.title.slice(0, 120),
          body: it.message.slice(0, 400),
          link: it.link || "/",
          type: it.type,
          tag: it.tag || it.type,
          collegeId: it.collegeId,
          ...(urgent ? { urgent: "1" } : {}),
        },
        webpush: { headers: { Urgency: urgent ? "high" : "normal", TTL: urgent ? "1800" : "86400" } },
      });
    }
  }
  return messages;
}

/** Sends the alerts to every device of their people now. Never throws. */
export async function sendPush(db: Firestore, items: PushItem[], deps: { messenger?: Messenger; now?: Date; force?: boolean } = {}): Promise<number> {
  try {
    if (!items.length || process.env.PUSH_DISABLED === "1") return 0;
    // Unit tests of other features (thousands of notify() calls on hand-made fakes) never reach for devices; the
    // push tests pass their own messenger.
    if (process.env.NODE_ENV === "test" && !deps.messenger) return 0;
    const docs = await loadDocs(db, [...new Set(items.map((i) => i.uid))]);
    const messages = buildMessages(items, docs, deps.now ?? new Date(), deps.force);
    if (!messages.length) return 0;
    const messenger = deps.messenger ?? ((await getMessagingLazy()) as unknown as Messenger);
    const dead = new Map<string, Set<string>>();
    let sent = 0;
    for (let i = 0; i < messages.length; i += 500) {
      const chunk = messages.slice(i, i + 500);
      const res = await messenger.sendEach(chunk.map(({ token, data, webpush }) => ({ token, data, webpush })));
      res.responses.forEach((r, k) => {
        if (r.success) { sent++; return; }
        if (r.error?.code && DEAD_TOKEN.has(r.error.code)) {
          const m = chunk[k];
          dead.set(m.uid, (dead.get(m.uid) ?? new Set()).add(m.deviceId));
        }
      });
    }
    for (const [uid, ids] of dead) {
      const update: Record<string, unknown> = { updatedAt: new Date().toISOString() };
      for (const id of ids) update[`devices.${id}`] = FieldValue.delete();
      await db.collection(PUSH_DEVICES).doc(uid).update(update).catch(() => {});
      forgetPushDevices(uid);
    }
    return sent;
  } catch (err) {
    console.error("[push] send failed", err);
    return 0;
  }
}

/**
 * Sends after the response has gone (Next.js `after`), so the request that raised the alert is not slowed by it.
 * Outside a request (a script) it sends straight away instead. Plugged into lib/push/hook.ts by lib/firebase/admin.ts.
 */
export async function queuePushAfterResponse(db: Firestore, items: PushItem[]): Promise<void> {
  if (!items.length || process.env.NODE_ENV === "test") return;
  try {
    const { after } = await import("next/server");
    after(() => sendPush(db, items).then(() => undefined));
  } catch {
    await sendPush(db, items);
  }
}
