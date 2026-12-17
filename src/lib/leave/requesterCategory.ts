import type { Firestore } from "firebase-admin/firestore";
import { loadCollegeSettings } from "@/lib/firestore/collegeSettings";
import { getOrCreateProfile } from "./profile";
import { computeEffectiveCategory } from "./categoryEngine";
import type { EffectiveLeaveCategory } from "@/types/leave";

// The Leave Approvals tab (New Joining / Vacation Staff / Non-Vacation Staff) each requester belongs to - the same
// answer the leave queue itself uses (their leave profile + the college's "new joining" years). One lookup per person.
// A person with no resolvable profile falls under "vacation" (the tab the page opens on), so nothing disappears.
export async function categoriesByUid(db: Firestore, collegeId: string, uids: readonly string[]): Promise<Map<string, EffectiveLeaveCategory>> {
  const unique = Array.from(new Set(uids.filter(Boolean)));
  const out = new Map<string, EffectiveLeaveCategory>();
  if (unique.length === 0) return out;
  const settings = await loadCollegeSettings(db, collegeId);
  await Promise.all(unique.map(async (uid) => {
    try {
      const profile = await getOrCreateProfile(db, collegeId, uid);
      out.set(uid, profile ? computeEffectiveCategory(profile, settings.newJoiningYears) : "vacation");
    } catch {
      out.set(uid, "vacation");
    }
  }));
  return out;
}
