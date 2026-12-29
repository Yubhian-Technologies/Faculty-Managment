import type { Firestore } from "firebase-admin/firestore";

// The seam between "an alert was written" (lib/notify.ts, workflowNotifications.ts) and the push sender
// (lib/push/send.ts). notify.ts is also imported by files that reach the browser bundle, so it must not import the
// sender (firebase-admin) itself: lib/firebase/admin.ts - loaded by every server path that writes an alert - plugs
// the sender in here. With no sender (the browser, unit tests on fakes) nothing is pushed.

export interface PushItemLike {
  uid: string;
  collegeId: string;
  type: string;
  title: string;
  message: string;
  link?: string | null;
  tag?: string;
}

type Sender = (db: Firestore, items: PushItemLike[]) => Promise<void>;
let sender: Sender | null = null;

export function setPushSender(fn: Sender | null) {
  sender = fn;
}

/** Pushes these alerts to their people's devices (after the response). Never throws. */
export async function queuePush(db: Firestore, items: PushItemLike[]): Promise<void> {
  if (!sender || !items.length || process.env.NODE_ENV === "test") return;
  try { await sender(db, items); } catch { /* a push never fails the request */ }
}
