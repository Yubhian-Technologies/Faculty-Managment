import type { Firestore } from "firebase-admin/firestore";
import { REVIEWABLE_MODULES } from "@/lib/research/coordinatorReview";

/**
 * How many records of each Research & Innovation module are waiting for R&D's verification (status PENDING).
 *
 * The R&D landing page used to download every record of all eleven modules (about 2,800 documents at VWU) and count
 * the PENDING ones in the browser. Firestore can count server-side: an aggregation costs one read per 1,000 index
 * entries, so the same numbers cost about a dozen reads. Same rule as before - PENDING is visible to R&D, so the
 * count equals what the old `?scope=all` lists held with `status === "PENDING"`.
 *
 * A module whose count fails is `null` (the page shows it as unavailable, never as "nothing waiting").
 */
export async function pendingCountsByModule(db: Firestore, collegeId: string): Promise<Record<string, number | null>> {
  const college = db.collection("colleges").doc(collegeId);
  const entries = await Promise.all(
    Object.entries(REVIEWABLE_MODULES).map(async ([slug, cfg]): Promise<[string, number | null]> => {
      try {
        const snap = await college.collection(cfg.collection).where("status", "==", "PENDING").count().get();
        return [slug, snap.data().count];
      } catch (err) {
        console.error(`[research pending count ${slug}]`, err);
        return [slug, null];
      }
    }),
  );
  return Object.fromEntries(entries);
}
