import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";

// The faculty guide: an optional faculty member a request is done under. They are told about it and can open it,
// but never decide it (that stays with the approval route).

export const GUIDE_ROLES = ["PANEL_MEMBER", "HOD"] as const;

export interface GuideOption { uid: string; name: string; department: string }

const users = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("users");

const cache = new Map<string, { at: number; value: Promise<GuideOption[]> }>();
const CACHE_MS = 5 * 60_000;

/** Everyone who can be picked as a guide, by name. Cached per college so opening the picker is not a read of every login. */
export function listGuides(db: Firestore, collegeId: string): Promise<GuideOption[]> {
  const hit = cache.get(collegeId);
  if (hit && Date.now() - hit.at < CACHE_MS && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  const value = users(db, collegeId).where("role", "in", [...GUIDE_ROLES]).select("name", "department", "isActive").get()
    .then((snap) => snap.docs.flatMap((d) => {
      const u = d.data() as { name?: string; department?: string; isActive?: boolean };
      return u.isActive === false || !u.name ? [] : [{ uid: d.id, name: u.name, department: u.department ?? "" }];
    }).sort((a, b) => a.name.localeCompare(b.name)));
  cache.set(collegeId, { at: Date.now(), value });
  value.catch(() => cache.delete(collegeId));
  return value;
}

/** The chosen guide as stored on the request. Refused unless they are an active faculty login of this college. */
export async function loadGuide(db: Firestore, collegeId: string, uid: string): Promise<{ guideUid: string; guideName: string }> {
  const snap = uid.includes("/") ? null : await users(db, collegeId).doc(uid).get();
  const u = snap?.data() as { name?: string; role?: string; isActive?: boolean } | undefined;
  if (!u?.name || u.isActive === false || !(GUIDE_ROLES as readonly string[]).includes(u.role ?? "")) {
    throw new ApprovalError("INVALID", "The selected faculty guide was not found. Select another one.", 400);
  }
  return { guideUid: uid, guideName: u.name };
}
