import type { DocumentData, Firestore } from "firebase-admin/firestore";
import { normalizeStaffMobile } from "@/lib/supportingStaff/staffLoginIdentity";

// Supporting Staff Mobile No - REQUIRED, and unique across ALL supporting staff of ALL colleges, because it is
// their sign-in username (staffLoginIdentity.ts).
//
// ENFORCEMENT
//  - Required on add, import and Create Login; on edit it can be changed (that moves the sign-in with it) but never
//    cleared. A staff member cannot change their own number (it is their username) - the College Office / HOD do.
//  - Format: 10 digits starting 6-9 after dropping +91 / 91 / 0, spaces and dashes; the 10 digits are stored.
//  - Uniqueness: `staffMobileKeys/{10 digits}` = { collegeId, staffId, reservedAt }, taken in a transaction (two adds
//    at the same moment cannot both win), plus a look at this college's staff already saved with that number.
//  - A claim is live only while its staff record exists AND still holds that number - so deleting a record or
//    changing its number frees the old one with nothing to release. A claim for a record not written yet counts as
//    live for PENDING_MS (an import creates its logins one row at a time before one commit).
//  - Sign-in by mobile reads only the claim (one document), then the record it names, and re-checks the record still
//    holds the number. Staff saved before the claims existed are reached once scripts/backfill-staff-mobile-keys.mjs
//    has run.
//  - Separate from Student Mobile No (studentMobileKeys) and from faculty: a staff number is only compared with
//    other supporting staff.

export const STAFF_MOBILE_KEYS = "staffMobileKeys";
const PENDING_MS = 10 * 60 * 1000;

export const STAFF_MOBILE_REQUIRED_MESSAGE = "Mobile No is required - it is the staff member's sign-in username";
export const STAFF_MOBILE_FORMAT_MESSAGE = "Mobile No must be exactly 10 digits, starting with 6, 7, 8 or 9";
export const STAFF_MOBILE_SELF_CHANGE_MESSAGE =
  "Your Mobile No is your sign-in username, so only your College Office or HOD can change it.";

export function staffMobileTakenMessage(mobile: string, holder: { name?: string; employeeId?: string; sameCollege?: boolean }): string {
  if (holder.sameCollege === false) return `Mobile No ${mobile} is already used by a staff member of another college`;
  const who = [holder.name?.trim(), holder.employeeId?.trim() ? `Employee ID ${holder.employeeId.trim()}` : ""].filter(Boolean).join(", ");
  return `Mobile No ${mobile} is already used by another staff member${who ? ` (${who})` : ""}`;
}

export class StaffMobileTakenError extends Error {
  constructor(public mobile: string, public holder: { name?: string; employeeId?: string; sameCollege: boolean }) {
    super("STAFF_MOBILE_TAKEN");
  }
  get userMessage() { return staffMobileTakenMessage(this.mobile, this.holder); }
}
export const isStaffMobileTaken = (e: unknown): e is StaffMobileTakenError => e instanceof StaffMobileTakenError;

const staffOf = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("supportingStaff");
const keyRef = (db: Firestore, mobile: string) => db.collection(STAFF_MOBILE_KEYS).doc(mobile);

function nameOf(d: DocumentData | undefined): string | undefined {
  const n = String(d?.legalName ?? "").trim() || String(d?.nameAsPerPan ?? "").trim();
  return n || undefined;
}

/** Another staff record of this college saved with this number (stored value), or null. */
export async function findStaffMobileHolder(db: Firestore, collegeId: string, mobile: string, exceptStaffId?: string) {
  const snap = await staffOf(db, collegeId).where("mobileNo", "==", mobile).limit(3).get();
  const hit = snap.docs.find((d) => d.id !== exceptStaffId);
  if (!hit) return null;
  return { id: hit.id, name: nameOf(hit.data()), employeeId: hit.get("employeeId") as string | undefined, sameCollege: true };
}

/**
 * Takes the number for this staff record. Throws StaffMobileTakenError when another staff member - in this or any
 * other college - holds it. Idempotent for the same record. Give it back with releaseStaffMobile if the write fails.
 */
export async function reserveStaffMobile(db: Firestore, collegeId: string, mobile: string, staffId: string): Promise<void> {
  const saved = await findStaffMobileHolder(db, collegeId, mobile, staffId);
  if (saved) throw new StaffMobileTakenError(mobile, saved);

  const ref = keyRef(db, mobile);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      const d = snap.data() as { staffId?: string; collegeId?: string; reservedAt?: { toMillis?: () => number } | Date; held?: boolean };
      const holderCollege = d.collegeId ?? collegeId;
      const mine = d.staffId === staffId && holderCollege === collegeId;
      if (d.staffId && !mine) {
        const owner = await tx.get(staffOf(db, holderCollege).doc(d.staffId));
        const reservedAt = d.reservedAt instanceof Date ? d.reservedAt.getTime() : d.reservedAt?.toMillis?.() ?? 0;
        const live = d.held || (owner.exists
          ? normalizeStaffMobile(owner.get("mobileNo")) === mobile
          : Date.now() - reservedAt < PENDING_MS);
        if (live) {
          const sameCollege = holderCollege === collegeId;
          throw new StaffMobileTakenError(mobile, {
            sameCollege,
            ...(sameCollege ? { name: nameOf(owner.data()), employeeId: owner.get("employeeId") as string | undefined } : {}),
          });
        }
      }
    }
    tx.set(ref, { staffId, collegeId, reservedAt: new Date() });
  });
}

/** Best effort: removes this record's claim (a write that had reserved it failed). Never throws. */
export async function releaseStaffMobile(db: Firestore, collegeId: string, mobile: string, staffId: string): Promise<void> {
  try {
    const ref = keyRef(db, mobile);
    const snap = await ref.get();
    if (snap.exists && snap.get("staffId") === staffId && (snap.get("collegeId") ?? collegeId) === collegeId) await ref.delete();
  } catch {
    // The claim goes stale on its own after PENDING_MS.
  }
}

export interface StaffLoginMatch {
  collegeId: string;
  staffId: string;
  uid: string;
  /** The record's own (personal) email, for Forgot Password. */
  personalEmail?: string;
  name?: string;
}

/** The staff login holding this 10-digit number, or null. One claim read + one record read. */
export async function findStaffLoginByMobile(db: Firestore, mobile: string): Promise<StaffLoginMatch | null> {
  if (!mobile) return null;
  const claim = await keyRef(db, mobile).get();
  if (!claim.exists) return null;
  const { staffId, collegeId } = claim.data() as { staffId?: string; collegeId?: string };
  if (!staffId || !collegeId) return null;
  const rec = await staffOf(db, collegeId).doc(staffId).get();
  if (!rec.exists || normalizeStaffMobile(rec.get("mobileNo")) !== mobile) return null;
  const uid = rec.get("userUid");
  if (typeof uid !== "string" || !uid) return null;
  return { collegeId, staffId, uid, personalEmail: rec.get("email") as string | undefined, name: nameOf(rec.data()) };
}

/**
 * The staff login holding this Employee ID, or null. A staff Employee ID is unique within its college only, so when
 * logins in two colleges share it nothing is returned (that person signs in with their Mobile No instead).
 * Needs the supportingStaff.employeeId collection-group index (firestore.indexes.json); without it, null.
 */
export async function findStaffLoginByEmployeeId(db: Firestore, employeeId: string): Promise<StaffLoginMatch | null> {
  const id = employeeId.trim();
  if (!id) return null;
  const variants = Array.from(new Set([id, id.toUpperCase(), id.toLowerCase()]));
  let docs;
  try {
    docs = (await db.collectionGroup("supportingStaff").where("employeeId", "in", variants).limit(5).get()).docs;
  } catch (err) {
    // The cross-college query needs the supportingStaff.employeeId collection-group index. Until it is deployed, ask
    // each college on its own (a single-college query needs no extra index), so sign-in never depends on a deploy.
    console.warn("[staffMobile] collection-group Employee ID lookup failed (index not deployed?) - asking each college", err);
    try {
      const colleges = await db.collection("colleges").listDocuments();
      const perCollege = await Promise.all(
        colleges.map((c) => c.collection("supportingStaff").where("employeeId", "in", variants).limit(5).get()),
      );
      docs = perCollege.flatMap((s) => s.docs);
    } catch (err2) {
      console.warn("[staffMobile] per-college Employee ID lookup for staff failed", err2);
      return null;
    }
  }
  const withLogin = docs.filter((d) => typeof d.get("userUid") === "string" && d.get("userUid"));
  const uids = new Set(withLogin.map((d) => d.get("userUid") as string));
  if (uids.size !== 1) return null;
  const d = withLogin[0];
  const collegeId = d.ref.path.split("/")[1] ?? ""; // colleges/{collegeId}/supportingStaff/{id}
  return { collegeId, staffId: d.id, uid: d.get("userUid") as string, personalEmail: d.get("email") as string | undefined, name: nameOf(d.data()) };
}
