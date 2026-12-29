import { getApps, initializeApp, cert, getApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { getStorage, type Storage } from "firebase-admin/storage";
import { installReadCounter } from "@/lib/firebase/readCounter";
import { setPushSender } from "@/lib/push/hook";
import { queuePushAfterResponse } from "@/lib/push/send";

// Every alert written on the server is also pushed to the person's devices (lib/push/hook.ts explains why here).
setPushSender(queuePushAfterResponse);

function getAdminApp(): App {
  if (getApps().length > 0) return getApp();

  const rawKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY ?? "";
  const privateKey = rawKey.replace(/^["']|["']$/g, "").replace(/\\n/g, "\n");

  return initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_ADMIN_PROJECT_ID,
      clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
      privateKey,
    }),
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  });
}

export async function getAdminAuth() {
  const { getAuth } = await import("firebase-admin/auth");
  return getAuth(getAdminApp());
}

/** Firebase Cloud Messaging (phone / computer push, lib/push/send.ts). Loaded only when a push is sent. */
export async function getAdminMessaging() {
  const { getMessaging } = await import("firebase-admin/messaging");
  return getMessaging(getAdminApp());
}

export function getAdminDb(): Firestore {
  const db = getFirestore(getAdminApp());
  // FIRESTORE_READ_LOG=1 only: logs which API routes read how many documents (lib/firebase/readCounter.ts).
  if (process.env.FIRESTORE_READ_LOG === "1") void installReadCounter();
  try {
    db.settings({ ignoreUndefinedProperties: true });
  } catch {
    // settings already locked or applied
  }
  return db;
}

export function getAdminStorage(): Storage {
  return getStorage(getAdminApp());
}

export const adminDb: Firestore = new Proxy({} as Firestore, {
  get(_target, prop) {
    const instance = getAdminDb();
    const val = (instance as unknown as Record<string, unknown>)[prop as string];
    return typeof val === "function" ? (val as (...a: unknown[]) => unknown).bind(instance) : val;
  },
});

export const adminStorage: Storage = new Proxy({} as Storage, {
  get(_target, prop) {
    const instance = getAdminStorage();
    const val = (instance as unknown as Record<string, unknown>)[prop as string];
    return typeof val === "function" ? (val as (...a: unknown[]) => unknown).bind(instance) : val;
  },
});
