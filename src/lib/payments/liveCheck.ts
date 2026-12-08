import type { Firestore } from "firebase-admin/firestore";
import type { Payment } from "@/types";
import { paymentProxyConfigured } from "./proxyPost";
import { checkPaymentStatus } from "./statusCheck";

// Asking CCAvenue directly about a payment that is still INITIATED, from the screens people are looking at - the
// Fees > Collect QR (counter) and a student's own Fees / My Payments / payment result pages. A payment made in a UPI
// app often never brings the browser back to CCAvenue's return address, which is the only other way a payment is
// recorded at once; the 15-minute sweep (api/cron/payment-status) is the safety net behind both. Recording always
// goes through checkPaymentStatus -> settlePayment (one transaction, never twice, receipt made).

export const LIVE_CHECK_EVERY_MS = 15_000;
/** A student's own payment is asked about from the screens for 2 hours after it started (the sweep after that). */
export const OWN_PAYMENT_LIVE_WINDOW_MS = 2 * 3600_000;

/** Whether to ask CCAvenue now: still INITIATED, at least 10 s old, started no later than `until`, and not asked in
 *  the last 15 s. Pure. */
export function needsLiveCheck(p: Pick<Payment, "status" | "createdAt" | "lastCheckedAt">, until: number, now: Date = new Date()): boolean {
  if (p.status !== "INITIATED") return false;
  const t = now.getTime();
  if (t - Date.parse(p.createdAt) < 10_000 || t > until) return false;
  return !p.lastCheckedAt || t - Date.parse(p.lastCheckedAt) >= LIVE_CHECK_EVERY_MS;
}

/** A student's own payment: asked about for 2 hours after it started. */
export const ownPaymentNeedsLiveCheck = (p: Pick<Payment, "status" | "createdAt" | "lastCheckedAt">, now: Date = new Date()) =>
  needsLiveCheck(p, Date.parse(p.createdAt) + OWN_PAYMENT_LIVE_WINDOW_MS, now);

/** Asks CCAvenue about each payment that needs it (at most `max`, one at a time). Never throws: a payment that
 *  could not be checked stays as it is and is asked about again on the next look or by the sweep. Returns how many
 *  changed (paid / failed). */
export async function liveCheckPayments(
  db: Firestore, collegeId: string, payments: Pick<Payment, "id" | "status" | "createdAt" | "lastCheckedAt">[],
  by: { uid: string; name: string }, opts: { max?: number; now?: Date } = {},
): Promise<number> {
  if (!paymentProxyConfigured()) return 0;
  const due = payments.filter((p) => ownPaymentNeedsLiveCheck(p, opts.now)).slice(0, opts.max ?? 3);
  let changed = 0;
  for (const p of due) {
    try {
      if ((await checkPaymentStatus(db, collegeId, p.id, by)).changed) changed++;
    } catch (err) {
      console.warn("[payments/liveCheck]", collegeId, p.id, err instanceof Error ? err.message : err);
    }
  }
  return changed;
}
