import { createHmac, timingSafeEqual } from "crypto";
import type { Firestore } from "firebase-admin/firestore";
import type { Payment } from "@/types";
import type { ExamFeeNotification } from "@/types/examFees";
import { semLabel } from "@/lib/academic/format";
import { examHeldLabel } from "@/lib/examResults/sheet";

// The "Digitally Verified" QR at the authorized signature of an exam fee receipt. The code is a signature of
// (college, payment) - nothing is stored: the public check recomputes it and reads the payment itself, so it always
// shows the payment as it is now (Paid / Refunded). The token is `<collegeId>.<paymentId>.<signature>`.
// Secret: SESSION_SECRET if set, else the Firebase admin private key (same choice as lib/students/signedIds.ts).

function secret(): string {
  const key = process.env.SESSION_SECRET ?? process.env.FIREBASE_ADMIN_PRIVATE_KEY;
  if (!key) throw new Error("SESSION_SECRET (or FIREBASE_ADMIN_PRIVATE_KEY) is not set");
  return key;
}

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const sign = (collegeId: string, paymentId: string) =>
  createHmac("sha256", secret()).update(`exam-receipt|${collegeId}|${paymentId}`).digest("base64url").slice(0, 16);

export function receiptVerifyToken(collegeId: string, paymentId: string): string {
  return `${collegeId}.${paymentId}.${sign(collegeId, paymentId)}`;
}

/** { collegeId, paymentId } when the token is genuine; else null. */
export function readReceiptVerifyToken(token: string): { collegeId: string; paymentId: string } | null {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return null;
  const [collegeId, paymentId, sig] = parts;
  if (!ID_RE.test(collegeId) || !ID_RE.test(paymentId)) return null;
  const expected = Buffer.from(sign(collegeId, paymentId));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return { collegeId, paymentId };
}

/** What the receipt prints about the exam: "II-I B.Tech (R22) Supplementary Examination (Nov 2026)". */
export interface ExamReceiptInfo { examType: string; particulars: string }

export const EXAM_TYPE_WORD: Record<string, string> = { REGULAR: "Regular", SUPPLEMENTARY: "Supplementary", REVALUATION: "Revaluation" };

export function examReceiptInfo(n: Pick<ExamFeeNotification, "year" | "semester" | "courseName" | "regulation" | "examType" | "examMonth">): ExamReceiptInfo {
  const type = EXAM_TYPE_WORD[n.examType] ?? n.examType;
  const sem = semLabel(n.semester, n.year);
  const parts = [sem, n.courseName, n.regulation ? `(${n.regulation})` : "", `${type} Examination`, n.examMonth ? `(${examHeldLabel(n.examMonth)})` : ""];
  return { examType: type, particulars: parts.filter(Boolean).join(" ") };
}

/** For the receipt routes: the exam line and the verify link of an EXAM payment (null for any other payment). */
export async function examReceiptExtras(db: Firestore, collegeId: string, p: Payment, origin: string) {
  if (p.purpose.kind !== "EXAM") return null;
  let exam: ExamReceiptInfo | null = null;
  try {
    const n = (await db.collection("colleges").doc(collegeId).collection("examNotifications").doc(p.purpose.notificationId).get()).data() as ExamFeeNotification | undefined;
    if (n) exam = examReceiptInfo(n);
  } catch { /* the receipt still prints with the payment's own label */ }
  return { exam, verifyUrl: `${origin}/verify-receipt/${receiptVerifyToken(collegeId, p.id)}` };
}
