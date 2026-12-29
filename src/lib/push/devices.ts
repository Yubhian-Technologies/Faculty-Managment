import type { Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import type { PushPrefs } from "@/lib/push/groups";
import { deviceIdOf, forgetPushDevices, MAX_DEVICES, PUSH_DEVICES, type PushDevice, type PushDevicesDoc } from "@/lib/push/send";

// Server side of /api/push/devices. A browser's token belongs to ONE person: `pushTokens/{deviceId}` names its
// owner, so when someone else signs in on the same phone / computer and turns alerts on, the token is taken off the
// previous person's list - their alerts never show on a device they no longer use.

export const PUSH_TOKENS = "pushTokens";

const PLATFORMS = new Set(["android", "ios", "desktop", "other"]);
const invalid = (msg: string) => new Error(`INVALID:${msg}`);

const tokenOf = (raw: unknown): string => {
  const t = typeof raw === "string" ? raw.trim() : "";
  if (t.length < 20 || t.length > 4096 || /\s/.test(t)) throw invalid("This browser did not give a valid notification token. Reload the page and turn notifications on again.");
  return t;
};

export function pushDevicesApi(db: Firestore, clock: () => Date = () => new Date()) {
  const docRef = (uid: string) => db.collection(PUSH_DEVICES).doc(uid);
  const ownerRef = (deviceId: string) => db.collection(PUSH_TOKENS).doc(deviceId);

  return {
    async read(uid: string) {
      const snap = await docRef(uid).get();
      const doc = (snap.exists ? snap.data() : {}) as PushDevicesDoc;
      const devices = Object.entries(doc.devices ?? {})
        .map(([id, d]) => ({ id, platform: d.platform, app: d.app === true, addedAt: d.addedAt, lastSeenAt: d.lastSeenAt }))
        .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
      return { prefs: doc.prefs ?? {}, devices };
    },

    async register(uid: string, rawToken: unknown, rawPlatform: unknown, rawApp?: unknown): Promise<string> {
      const token = tokenOf(rawToken);
      const platform = typeof rawPlatform === "string" && PLATFORMS.has(rawPlatform) ? rawPlatform : "other";
      const deviceId = await deviceIdOf(token);
      const now = clock().toISOString();
      const previousOwner = await db.runTransaction(async (tx) => {
        const [mine, owner] = await Promise.all([tx.get(docRef(uid)), tx.get(ownerRef(deviceId))]);
        const doc = (mine.exists ? mine.data() : { uid }) as PushDevicesDoc;
        const devices: Record<string, PushDevice> = { ...(doc.devices ?? {}) };
        // Once seen in the Home Screen app, the device stays counted as the app (the same token in the browser tab).
        const app = rawApp === true || devices[deviceId]?.app === true;
        devices[deviceId] = { token, platform, ...(app ? { app: true } : {}), addedAt: devices[deviceId]?.addedAt ?? now, lastSeenAt: now };
        // At most MAX_DEVICES: the ones not seen for longest go first.
        const keep = Object.entries(devices).sort((a, b) => b[1].lastSeenAt.localeCompare(a[1].lastSeenAt)).slice(0, MAX_DEVICES);
        tx.set(docRef(uid), { uid, devices: Object.fromEntries(keep), ...(doc.prefs ? { prefs: doc.prefs } : {}), updatedAt: now });
        const was = owner.exists ? String(owner.data()?.uid ?? "") : "";
        tx.set(ownerRef(deviceId), { uid, updatedAt: now });
        return was && was !== uid ? was : "";
      });
      if (previousOwner) {
        await docRef(previousOwner).update({ [`devices.${deviceId}`]: FieldValue.delete(), updatedAt: now }).catch(() => {});
        forgetPushDevices(previousOwner);
      }
      forgetPushDevices(uid);
      return deviceId;
    },

    async remove(uid: string, body: { token?: unknown; deviceId?: unknown }) {
      const deviceId = typeof body.deviceId === "string" && /^[0-9a-f]{24}$/.test(body.deviceId)
        ? body.deviceId
        : await deviceIdOf(tokenOf(body.token));
      const now = clock().toISOString();
      const snap = await docRef(uid).get();
      if (snap.exists && (snap.data() as PushDevicesDoc).devices?.[deviceId]) {
        await docRef(uid).update({ [`devices.${deviceId}`]: FieldValue.delete(), updatedAt: now });
      }
      const owner = await ownerRef(deviceId).get();
      if (owner.exists && owner.data()?.uid === uid) await ownerRef(deviceId).delete();
      forgetPushDevices(uid);
    },

    async savePrefs(uid: string, prefs: PushPrefs) {
      await docRef(uid).set({ uid, prefs, updatedAt: clock().toISOString() }, { merge: true });
      forgetPushDevices(uid);
    },
  };
}
