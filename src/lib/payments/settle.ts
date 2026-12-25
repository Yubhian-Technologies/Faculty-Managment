import type { Firestore } from "firebase-admin/firestore";
import { CERTIFICATE_REQUESTS_COL } from "@/lib/certifications/transitions";
import { sameAmount, type CcavResponse } from "./ccavenue";
import { paymentOf, paymentRefs } from "./server";
import { applyOnlinePayment, onlineReceiptId } from "@/lib/fees/online";
import { applyExamPayment } from "@/lib/examFees/rules";
import { emptyRegistration, notificationsCol, registrationRef } from "@/lib/examFees/refs";
import type { CertificateRequest, ExamFeeNotification, ExamRegistration, Payment, PaymentStatus, StudentFeeAccount } from "@/types";

// Records CCAvenue's answer on a payment - once. The same answer arriving twice (the redirect and a
// later status check, a browser refresh) changes nothing. A SUCCESS marks what was paid for as paid in the same
// transaction: the certificate request's `feePaid`, or (student fees) a fee receipt with the payment's own receipt
// number on the student's fee account (lib/fees/online.ts) - paying more than is due is flagged for a refund.

export type Settlement =
  | { kind: "IGNORE"; reason: string }
  | { kind: "SET"; status: PaymentStatus; note?: string };

/**
 * What a response does to a payment (pure). Only an INITIATED / FAILED / ABORTED payment can change;
 * a SUCCESS needs the same order, amount and currency we asked for - otherwise it is recorded as
 * FAILED with the reason, for Accounts to look at.
 */
export function decideSettlement(p: Pick<Payment, "id" | "status" | "amount" | "collegeId">, r: CcavResponse): Settlement {
  if (r.orderId !== p.id) return { kind: "IGNORE", reason: "Different order" };
  if (p.status === "SUCCESS" || p.status === "REFUNDED" || p.status === "PARTIALLY_REFUNDED") return { kind: "IGNORE", reason: "Already settled" };
  if (r.outcome !== "SUCCESS") {
    // A failed / aborted answer never overwrites one already recorded the same way.
    return p.status === r.outcome ? { kind: "IGNORE", reason: "Already recorded" } : { kind: "SET", status: r.outcome };
  }
  if (r.merchantParam1 && r.merchantParam1 !== p.collegeId) return { kind: "SET", status: "FAILED", note: "The payment answer was for another college" };
  // The order amount is mer_amount (what the college receives); `amount` can add CCAvenue's convenience fee + tax
  // paid by the student. Older answers without mer_amount are checked on `amount`.
  const orderAmount = Number.isFinite(r.merAmount) ? r.merAmount : r.amount;
  if (!sameAmount(orderAmount, p.amount)) return { kind: "SET", status: "FAILED", note: `Amount mismatch: asked ₹${p.amount}, CCAvenue reported ₹${Number.isFinite(r.merAmount) ? r.fields.mer_amount : r.fields.amount ?? "?"}` };
  if (r.currency && r.currency !== "INR") return { kind: "SET", status: "FAILED", note: `Currency mismatch: ${r.currency}` };
  return { kind: "SET", status: "SUCCESS" };
}

const istMonth = (at: Date) => { const ist = new Date(at.getTime() + 5.5 * 3600_000); return { yy: String(ist.getUTCFullYear()).slice(2), mm: String(ist.getUTCMonth() + 1).padStart(2, "0"), key: `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}` }; };

/** <college code>/FR/<yy>/<mm>/<0001> - e.g. VWU/FR/26/12/0001 (IST month; the number starts again each month). */
export function receiptNumber(code: string, at: Date, seq: number, series = "FR"): string {
  const { yy, mm } = istMonth(at);
  return `${code}/${series}/${yy}/${mm}/${String(seq).padStart(4, "0")}`;
}

const SMALL_WORDS = new Set(["OF", "AND", "FOR", "THE", "&", "AT", "IN"]);
/** The college's short code for receipt numbers: its own `code` when set, else the initials of its name
 *  ("VISHNU WOMEN'S UNIVERSITY" -> VWU, "VISHNU INSTITUTE OF TECHNOLOGY" -> VIT). */
export function collegeReceiptCode(college: { code?: string; name?: string } | undefined): string {
  const own = String(college?.code ?? "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
  if (own) return own;
  const initials = String(college?.name ?? "").toUpperCase().split(/[\s.]+/).filter((w) => w && !SMALL_WORDS.has(w)).map((w) => w.replace(/[^A-Z0-9]/g, "")[0] ?? "").join("");
  return initials || "FMS";
}

/** The next receipt number from the college's counter (paymentSettings/receiptCounter {month, next}) - a new month
 *  starts at 1 - and what to write back. Pure. */
export function nextReceipt(counter: { month?: string; next?: number } | undefined, college: { code?: string; name?: string } | undefined, at: Date, series = "FR") {
  const { key } = istMonth(at);
  // A counter of another month - or of the old FR- series, which kept no month - starts again at 1.
  const seq = counter?.month === key ? Number(counter.next ?? 1) || 1 : 1;
  return { receiptNo: receiptNumber(collegeReceiptCode(college), at, seq, series), counter: { month: key, next: seq + 1 } };
}

export interface SettleResult { payment: Payment; changed: boolean; newlyPaid: boolean; alreadyPaidByOther: boolean }

export async function settlePayment(db: Firestore, collegeId: string, r: CcavResponse): Promise<SettleResult | null> {
  const ref = paymentRefs(db, collegeId).payments.doc(r.orderId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const p = paymentOf(snap.id, snap.data());
    const decision = decideSettlement(p, r);
    if (decision.kind === "IGNORE") return { payment: p, changed: false, newlyPaid: false, alreadyPaidByOther: false };

    // Reads first (Firestore transactions): what was paid for.
    const reqRef = p.purpose.kind === "CERTIFICATE" ? CERTIFICATE_REQUESTS_COL(db, collegeId).doc(p.purpose.requestId) : null;
    const reqSnap = reqRef && decision.status === "SUCCESS" ? await tx.get(reqRef) : null;
    const feeRef = p.purpose.kind === "FEE" ? paymentRefs(db, collegeId).college.collection("studentFees").doc(p.purpose.accountId) : null;
    const feeSnap = feeRef && decision.status === "SUCCESS" ? await tx.get(feeRef) : null;
    // Exam fees: what this student has paid for on the notification, and the notification itself.
    const exam = p.purpose.kind === "EXAM" && decision.status === "SUCCESS" ? p.purpose : null;
    const examRef = exam ? registrationRef(db, collegeId, exam.notificationId, p.studentId) : null;
    const noticeRef = exam ? notificationsCol(db, collegeId).doc(exam.notificationId) : null;
    const [examSnap, noticeSnap] = examRef && noticeRef ? await Promise.all([tx.get(examRef), tx.get(noticeRef)]) : [null, null];
    // A successful payment gets the college's next receipt number (one series per college, restarting each month; exam fees have their own).
    const counterRef = paymentRefs(db, collegeId).college.collection("paymentSettings").doc(p.purpose.kind === "EXAM" ? "examReceiptCounter" : "receiptCounter");
    const needsNo = decision.status === "SUCCESS" && !p.receiptNo;
    const [counterSnap, collegeSnap] = needsNo ? await Promise.all([tx.get(counterRef), tx.get(paymentRefs(db, collegeId).college)]) : [null, null];

    const now = new Date().toISOString();
    const next: Payment = {
      ...p,
      status: decision.status,
      trackingId: r.trackingId || p.trackingId, bankRefNo: r.bankRefNo || p.bankRefNo,
      paymentMode: r.paymentMode || p.paymentMode, cardName: r.cardName || p.cardName,
      ...(Number.isFinite(r.amount) && !sameAmount(r.amount, p.amount) ? { chargedAmount: r.amount } : {}),
      gatewayStatus: r.orderStatus, statusMessage: r.statusMessage, failureMessage: decision.note ?? r.failureMessage,
      gatewayResponse: r.fields, settledAt: now, updatedAt: now,
    };
    if (needsNo) {
      const n = nextReceipt(counterSnap?.data(), collegeSnap?.data(), new Date(), p.purpose.kind === "EXAM" ? "EX" : "FR");
      next.receiptNo = n.receiptNo;
      tx.set(counterRef, { ...n.counter, updatedAt: now }, { merge: true });
    }
    let alreadyPaidByOther = false;
    if (decision.status === "SUCCESS" && reqRef && reqSnap?.exists) {
      const req = reqSnap.data() as CertificateRequest;
      if (req.status === "CANCELLED" || req.status === "REJECTED") {
        alreadyPaidByOther = true;
        next.needsRefund = true;
        next.failureMessage = `The certificate request was ${req.status.toLowerCase()} - refund this payment.`;
      } else if (req.feePaid && req.feePaid.paymentId !== p.id) {
        // Paid twice (two tabs): this one is kept as SUCCESS and flagged for a refund.
        alreadyPaidByOther = true;
        next.needsRefund = true;
        next.failureMessage = `Paid twice - the fee was already paid by order ${req.feePaid.paymentId}. Refund this one.`;
      } else {
        tx.update(reqRef, { feePaid: { paymentId: p.id, trackingId: next.trackingId ?? "", bankRefNo: next.bankRefNo ?? "", amount: p.amount, at: now }, updatedAt: new Date() });
      }
    }
    if (decision.status === "SUCCESS" && feeRef) {
      const account = feeSnap?.exists ? (feeSnap.data() as StudentFeeAccount) : null;
      const applied = account && next.receiptNo ? applyOnlinePayment(account, next, next.receiptNo, now) : null;
      if (!applied || applied.excess) {
        alreadyPaidByOther = true;
        next.needsRefund = true;
        next.failureMessage = !account ? "The student's fee account was not found. Refund this payment." : `More than the fee due (balance Rs. ${account.balance}). Refund this payment.`;
      } else {
        tx.set(paymentRefs(db, collegeId).college.collection("feeReceipts").doc(onlineReceiptId(p.id)), applied.receipt);
        tx.set(feeRef, applied.account);
      }
    }
    let examRecorded = false;
    if (exam && examRef && noticeRef && next.receiptNo) {
      const current = (examSnap?.data() as ExamRegistration | undefined) ?? emptyRegistration(collegeId, exam.notificationId, p);
      const applied = applyExamPayment(current, { id: p.id, amount: p.amount, fine: exam.fine, items: exam.items }, next.receiptNo, now);
      if (applied.duplicate > 0) {
        alreadyPaidByOther = true;
        next.needsRefund = true;
        next.failureMessage = `Rs. ${applied.duplicate} of this was already paid by another order. Refund that amount.`;
      }
      if (applied.registration !== current) {
        examRecorded = true;
        tx.set(examRef, applied.registration);
        const paidIds = (noticeSnap?.data() as ExamFeeNotification | undefined)?.paidSubjectIds;
        const added = exam.items.map((i) => i.subjectId).filter((id) => !paidIds?.includes(id));
        if (noticeSnap?.exists && added.length) tx.update(noticeRef, { paidSubjectIds: [...(paidIds ?? []), ...added] });
      }
    }
    const { id: _id, ...data } = next;
    void _id;
    tx.set(ref, data);
    return { payment: next, changed: true, newlyPaid: decision.status === "SUCCESS" && (!alreadyPaidByOther || examRecorded), alreadyPaidByOther };
  });
}
