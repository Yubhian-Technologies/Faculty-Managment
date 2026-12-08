import type { Firestore } from "firebase-admin/firestore";
import { degreeShort } from "@/lib/whatsapp/rules";

// The class line printed on fee receipts (From ... and Narration), the college's own short form:
// "I B.Tech. ECE" = year of study in Roman, the degree's short name, the department's code (its name when no code).

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];

/** "I B.Tech. ECE". Pure. */
export function receiptClassLine(year: number | null | undefined, courseName: string | undefined, departmentCode: string | undefined, department: string | undefined): string {
  const deg = courseName ? degreeShort("", courseName) : "";
  const degree = deg && deg.includes(".") && !deg.endsWith(".") ? `${deg}.` : deg;
  const branch = departmentCode?.trim() || department?.trim() || "";
  // A one-branch programme (MBA, MCA ...) whose department is the programme itself: not written twice.
  const same = branch && deg && branch.replace(/\./g, "").toUpperCase() === deg.replace(/\./g, "").toUpperCase();
  return [year ? ROMAN[year] ?? String(year) : "", degree, same ? "" : branch].filter(Boolean).join(" ");
}

const cache = new Map<string, { at: number; codes: Map<string, string> }>();
/** Department name (upper-case) -> code, per college, 10 minutes. */
export async function departmentCodes(db: Firestore, collegeId: string): Promise<Map<string, string>> {
  const hit = cache.get(collegeId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.codes;
  const snap = await db.collection("colleges").doc(collegeId).collection("departments").select("name", "code").get();
  const codes = new Map<string, string>();
  for (const d of snap.docs) { const n = String(d.get("name") ?? "").trim().toUpperCase(); const c = String(d.get("code") ?? "").trim(); if (n && c) codes.set(n, c); }
  cache.set(collegeId, { at: Date.now(), codes });
  return codes;
}
export const codeOf = (codes: Map<string, string>, department: string | undefined) => (department ? codes.get(department.trim().toUpperCase()) : undefined);
