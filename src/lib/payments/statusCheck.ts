import type { Firestore } from "firebase-admin/firestore";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify } from "@/lib/notify";
import { CcavApiRefused, CcavOrderNotFound, orderStatus } from "./ccavenueApi";
import type { CcavResponse } from "./ccavenue";
import { paymentProxyConfigured } from "./proxyPost";
import { activeCcavenue, gatewayOf, PaymentError, paymentOf, paymentRefs } from "./server";
import { settlePayment } from "./settle";
import type { Payment } from "@/types";

// Asks CCAvenue (Order Status API, through the static-IP proxy) what happened to one payment and
// records it with the same `settlePayment` the redirect uses - so a student who closed the browser
// before coming back still gets their fee marked paid. Repeating it changes nothing.

/** An order CCAvenue still has no record of this long after it was started was never paid there (its page times out). */
export const NOT_FOUND_CLOSE_MINUTES = 60;
export const NEVER_PAID_NOTE = "Not paid - the payment was not completed on CCAvenue's page (CCAvenue has no record of it).";

/** Payments worth asking about: not paid yet (INITIATED, or FAILED / ABORTED that may have gone through). */
export const checkable = (p: Pick<Payment, "status">) => p.status === "INITIATED" || p.status === "FAILED" || p.status === "ABORTED";

export async function checkPaymentStatus(db: Firestore, collegeId: string, paymentId: string, by: { uid: string; name: string }): Promise<{ payment: Payment; changed: boolean }> {
  if (!paymentProxyConfigured()) throw new PaymentError("Status checks need the static IP proxy - check this order in the CCAvenue dashboard", 409);
  const ref = paymentRefs(db, collegeId).payments.doc(paymentId);
  const snap = await ref.get();
  if (!snap.exists) throw new PaymentError("Payment not found", 404);
  const before = paymentOf(snap.id, snap.data());
  const account = await activeCcavenue(db, collegeId, gatewayOf(before.purpose));
  if (!account) throw new PaymentError("Online payment is off for this college", 409);
  if (!checkable(before)) return { payment: before, changed: false };

  const now = new Date().toISOString();
  let answer: CcavResponse | null;
  try {
    answer = await orderStatus(account, paymentId);
  } catch (err) {
    if (err instanceof CcavOrderNotFound) return notFoundAtCcavenue(db, ref, before, now);
    if (err instanceof CcavApiRefused) {
      // Recorded, so the 15-minute sweep moves on to other orders instead of asking about this one every run.
      await ref.update({ lastCheckedAt: now, statusCheckCount: (before.statusCheckCount ?? 0) + 1, lastCheckRefused: true });
      throw new PaymentError(`Unable to check the status: ${err.message}`, 503, "API_REFUSED");
    }
    console.error("[payments/statusCheck]", paymentId, err);
    throw new PaymentError("Unable to reach CCAvenue to check the status. Try again in a few minutes.", 503, "UNREACHABLE");
  }
  if (!answer) {
    await ref.update({ lastCheckedAt: now, statusCheckCount: (before.statusCheckCount ?? 0) + 1, lastCheckRefused: false });
    return { payment: { ...before, lastCheckedAt: now }, changed: false };
  }
  const settled = await settlePayment(db, collegeId, answer);
  await ref.update({ lastCheckedAt: now, statusCheckCount: (before.statusCheckCount ?? 0) + 1, lastCheckRefused: false });
  if (!settled) return { payment: before, changed: false };
  const p = settled.payment;
  if (settled.changed) {
    await writeAuditLogSafe(db, collegeId, {
      action: `PAYMENT_${p.status}`, performedBy: by.uid, performedByName: by.name, targetId: p.id,
      details: { via: "CCAvenue status check", amount: p.amount, trackingId: p.trackingId ?? "", gatewayStatus: answer.orderStatus },
    });
    if (settled.newlyPaid) {
      await notify(db, collegeId, p.studentUid, "PAYMENT_RECEIVED", "Payment received",
        `₹${p.amount} paid for ${p.purpose.label} (CCAvenue ref ${p.trackingId}).`, `/student/payments/${encodeURIComponent(p.id)}`);
    }
  }
  return { payment: { ...p, lastCheckedAt: now }, changed: settled.changed };
}

/**
 * CCAvenue doesn't know the order: the student opened the payment page in the app but never paid on CCAvenue's.
 * Recent orders are left as they are (they may still be paying - e.g. a counter QR); older ones are closed as
 * ABORTED ("Cancelled") with a note. A later answer from CCAvenue can still mark it paid (`decideSettlement`).
 */
async function notFoundAtCcavenue(db: Firestore, ref: FirebaseFirestore.DocumentReference, before: Payment, now: string): Promise<{ payment: Payment; changed: boolean }> {
  const count = (before.statusCheckCount ?? 0) + 1;
  const ageMin = (Date.parse(now) - Date.parse(before.createdAt)) / 60_000;
  if (!(ageMin >= NOT_FOUND_CLOSE_MINUTES) || before.status !== "INITIATED") {
    await ref.update({ lastCheckedAt: now, statusCheckCount: count, lastCheckRefused: false });
    return { payment: { ...before, lastCheckedAt: now, statusCheckCount: count }, changed: false };
  }
  const next = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const cur = paymentOf(snap.id, snap.data());
    if (cur.status !== "INITIATED") return null; // settled meanwhile (the redirect came back) - leave it
    const patch = { status: "ABORTED" as const, gatewayStatus: "Not found", failureMessage: NEVER_PAID_NOTE, settledAt: now, updatedAt: now, lastCheckedAt: now, statusCheckCount: count, lastCheckRefused: false };
    tx.update(ref, patch);
    return { ...cur, ...patch };
  });
  return next ? { payment: next, changed: true } : { payment: before, changed: false };
}
