import { randomBytes } from "crypto";
import type { Firestore } from "firebase-admin/firestore";

// The QR on a Student Profile: every download writes studentProfileVerifications/{code} (top level, like
// certificateVerifications) with only what the public check shows - never phone, address, family, fees or attendance.
export interface ProfileVerification {
  collegeId: string; studentId: string; collegeName: string; name: string; rollNumber: string; course: string; branch: string;
  year: number | null; cgpa: number | null; issuedAt: string; issuedByName: string; issuedByRole: string;
}
export const PROFILE_CODE_RE = /^[A-Z0-9]{10}$/;
export const verificationsCol = (db: Firestore) => db.collection("studentProfileVerifications");
const newCode = () => randomBytes(8).toString("base64url").replace(/[-_]/g, "").toUpperCase().slice(0, 10).padEnd(10, "X");

export async function createVerification(db: Firestore, v: ProfileVerification): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    try { await verificationsCol(db).doc(code).create(v); return code; } catch (e) { if (i === 4) throw e; }
  }
  throw new Error("unreachable");
}

/** The public view of a code (null = unknown). */
export async function readVerification(db: Firestore, code: string) {
  if (!PROFILE_CODE_RE.test(code)) return null;
  const v = (await verificationsCol(db).doc(code).get()).data() as ProfileVerification | undefined;
  if (!v) return null;
  return { collegeName: v.collegeName, name: v.name, rollNumber: v.rollNumber, course: v.course, branch: v.branch, year: v.year, cgpa: v.cgpa, issuedAt: v.issuedAt, issuedByName: v.issuedByName, issuedByRole: v.issuedByRole };
}
