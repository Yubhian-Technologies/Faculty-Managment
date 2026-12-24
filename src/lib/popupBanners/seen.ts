// "Already shown on this device today": one localStorage flag per banner, expiring at midnight (IST).
import { endOfIstDayMs } from "./rules";

const PREFIX = "fms-popup-banner:";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function wasSeen(store: Store, id: string, now: Date = new Date()): boolean {
  try {
    const until = Number(store.getItem(PREFIX + id));
    if (until > now.getTime()) return true;
    store.removeItem(PREFIX + id);
  } catch {
    // Storage can be blocked; showing the banner again is the safe failure.
  }
  return false;
}

export function markSeen(store: Store, id: string, now: Date = new Date()): void {
  try {
    store.setItem(PREFIX + id, String(endOfIstDayMs(now)));
  } catch {
    // See above.
  }
}
