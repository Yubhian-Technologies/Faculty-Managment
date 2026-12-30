import { createHmac } from "crypto";
import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";

// The QR on a Student Profile: studentProfileVerifications/{code} (top level, like certificateVerifications) with only
// what the public check shows - never phone, address, family, fees or attendance. The code is worked out from those
// figures, the issuer and the date, so the same profile on the same day reuses its record.
export interface ProfileVerification {
  collegeId: string; studentId: string; collegeName: string; name: string; rollNumber: string; course: string; branch: string;
  year: number | null; cgpa: number | null; issuedAt: string; issuedByName: string; issuedByRole: string;
}
export const PROFILE_CODE_RE = /^[A-Z0-9]{10}$/;
export const verificationsCol = (db: Firestore) => db.collection("studentProfileVerifications");
const CODE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

// A server secret, so a code can't be guessed from the printed figures (same choice as lib/examFees/receiptVerify.ts).
function codeOf(v: ProfileVerification): string {
  const key = process.env.SESSION_SECRET ?? process.env.FIREBASE_ADMIN_PRIVATE_KEY;
  if (!key) throw new Error("SESSION_SECRET (or FIREBASE_ADMIN_PRIVATE_KEY) is not set");
  const facts = [v.collegeId, v.studentId, v.collegeName, v.name, v.rollNumber, v.course, v.branch, v.year, v.cgpa, v.issuedByName, v.issuedByRole, istDateKey(new Date(v.issuedAt))];
  const digest = createHmac("sha256", key).update(`student-profile|${JSON.stringify(facts)}`).digest();
  return Array.from(digest.subarray(0, 10), (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
}

export async function createVerification(db: Firestore, v: ProfileVerification): Promise<string> {
  const code = codeOf(v);
  try {
    await verificationsCol(db).doc(code).create(v);
  } catch (e) {
    if ((e as { code?: unknown }).code !== 6) throw e; // 6 = already written today for these facts
  }
  return code;
}

/** The public view of a code (null = unknown). */
export async function readVerification(db: Firestore, code: string) {
  if (!PROFILE_CODE_RE.test(code)) return null;
  const v = (await verificationsCol(db).doc(code).get()).data() as ProfileVerification | undefined;
  if (!v) return null;
  return { collegeName: v.collegeName, name: v.name, rollNumber: v.rollNumber, course: v.course, branch: v.branch, year: v.year, cgpa: v.cgpa, issuedAt: v.issuedAt, issuedByName: v.issuedByName, issuedByRole: v.issuedByRole };
}
