import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { cachedValue } from "@/lib/firestore/sharedReads";
import type { PopupBanner } from "@/types";

export type StoredPopupBanner = PopupBanner & { path: string };

const CACHE_MS = 60_000;
const cacheKey = (collegeId: string) => `popup-banners/${collegeId}`;

export const popupBannersRef = (db: Firestore, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("popupBanners");

export async function listBanners(db: Firestore, collegeId: string): Promise<StoredPopupBanner[]> {
  const snap = await popupBannersRef(db, collegeId).orderBy("createdAt", "desc").limit(50).get();
  return snap.docs.map((d) => ({ ...(d.data() as Omit<StoredPopupBanner, "id">), id: d.id }));
}

/** Every signed-in person asks for the banners, so one read is shared per server instance for a minute. */
export const cachedBanners = (db: Firestore, collegeId: string) => cachedValue(cacheKey(collegeId), CACHE_MS, () => listBanners(db, collegeId));

/** The holiday's date (YYYY-MM-DD, IST) per linked holiday id; a deleted holiday is left out. */
export async function holidayDates(db: Firestore, collegeId: string, ids: string[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) return new Map();
  const col = db.collection("colleges").doc(collegeId).collection("holidays");
  const docs = await db.getAll(...unique.map((id) => col.doc(id)));
  return new Map(docs.filter((d) => d.exists).map((d) => [d.id, istDateKey(d.get("date").toDate())]));
}
