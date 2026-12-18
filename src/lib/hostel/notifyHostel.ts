import type { Firestore } from "firebase-admin/firestore";
import { batchNotify } from "@/lib/notify";
import type { HostelAllotment } from "@/types/hostel";
import { hostelCol } from "./server";

/** Sends an in-app notification to location-level logins (Administration, DCW, Wardens). */
export async function notifyLocationUsers(
  db: Firestore,
  locationId: string,
  toUids: string[],
  type: string,
  title: string,
  message: string,
  link: string,
): Promise<void> {
  const unique = Array.from(new Set(toUids.filter(Boolean)));
  if (unique.length === 0) return;
  try {
    const col = db.collection("locations").doc(locationId).collection("locationNotifications");
    const createdAt = new Date();
    if (typeof db.batch === "function") {
      for (let i = 0; i < unique.length; i += 500) {
        const batch = db.batch();
        for (const toUid of unique.slice(i, i + 500)) {
          batch.set(col.doc(), {
            toUid,
            locationId,
            type,
            title,
            message,
            link,
            read: false,
            createdAt,
          });
        }
        await batch.commit();
      }
      return;
    }
    await Promise.all(
      unique.map((toUid) =>
        col.doc().set({ toUid, locationId, type, title, message, link, read: false, createdAt }),
      ),
    );
  } catch {
    /* non-fatal */
  }
}

/** Sends a student notification to every allotted student in `blockIds` (or all blocks if empty). */
export async function notifyStudentsInBlocks(
  db: Firestore,
  locationId: string,
  blockIds: string[],
  type: string,
  title: string,
  message: string,
  link: string,
): Promise<void> {
  try {
    const snap = await hostelCol(db, locationId, "hostelAllotments").where("status", "==", "ACTIVE").get();
    const targetSet = blockIds.length > 0 ? new Set(blockIds) : null;
    const byCollege = new Map<string, string[]>();
    for (const doc of snap.docs) {
      const a = doc.data() as HostelAllotment;
      if (targetSet && !targetSet.has(a.blockId)) continue;
      const list = byCollege.get(a.collegeId) ?? [];
      list.push(a.studentId);
      byCollege.set(a.collegeId, list);
    }

    await Promise.all(
      [...byCollege.entries()].map(async ([collegeId, studentIds]) => {
        const col = db.collection("colleges").doc(collegeId).collection("students");
        const snaps = await Promise.all(studentIds.map((id) => col.doc(id).get()));
        const uids = snaps
          .map((s) => (s.exists ? (s.data() as { uid?: string }).uid : undefined))
          .filter((u): u is string => Boolean(u));
        if (uids.length > 0) {
          await batchNotify(db, collegeId, uids, type, title, message, link).catch(() => undefined);
        }
      }),
    );
  } catch {
    /* non-fatal */
  }
}
