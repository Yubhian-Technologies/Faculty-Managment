// Supporting Staff sign-in identity. Browser-safe (the login page imports it) - nothing here may touch node-only APIs.
//
// A Supporting Staff member signs in with their MOBILE NO (always), or their Employee ID when they have one, or
// their College Email when they have one - the same password for all three. Mobile No is required on every staff
// record and unique across ALL staff of ALL colleges (staffMobile.ts), so the login page needs no college picker.
//
// Firebase Auth needs an email: a staff member with no College Email gets a synthetic, non-deliverable one that
// names their staff record, never their number - so changing the Mobile No never touches the Auth account; the
// number is only the key that finds it (staffMobileKeys/{number} -> the record -> its userUid).

export const STAFF_LOGIN_DOMAIN = "staff.internal";

/** The Auth email for a staff login created without a College Email. Fixed for the life of the account. */
export function staffLoginEmailFor(staffDocId: string): string {
  return `staff.${staffDocId.trim().toLowerCase()}@${STAFF_LOGIN_DOMAIN}`;
}

/** True for a synthetic sign-in address (cannot receive mail). */
export function isStaffPlaceholderEmail(email: string | undefined | null): boolean {
  return /@staff\.internal$/i.test(String(email ?? "").trim());
}

const VALID_MOBILE = /^[6-9]\d{9}$/;

/** The 10-digit form of a typed number: spaces / dashes dropped, a leading +91 / 91 / 0 removed. */
export function normalizeStaffMobile(raw: unknown): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d;
}

/**
 * The 10-digit mobile number a sign-in identifier stands for, or "" when it is not one. Only an identifier made of
 * digits (with optional +, spaces, dashes, brackets) counts - a Regd. No or an Employee ID with letters never does.
 */
export function mobileFromIdentifier(identifier: string): string {
  const typed = identifier.trim();
  if (!typed || !/^[+\d\s()-]+$/.test(typed)) return "";
  const n = normalizeStaffMobile(typed);
  return VALID_MOBILE.test(n) ? n : "";
}

export const isValidStaffMobile = (n: string) => VALID_MOBILE.test(n);
