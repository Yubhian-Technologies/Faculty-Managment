import type { Firestore } from "firebase-admin/firestore";
import { blocksResubmission, permissionKey } from "./permissionView";
import type { PermissionRequestStatus } from "@/types/permission";

export interface NewPermission {
  uid: string;
  date: string;
  fromTime: string;
  toTime: string;
  status: PermissionRequestStatus;
  [field: string]: unknown;
}

/**
 * Saves a permission request once. A repeat of one that still stands returns the original (`created: false`).
 * The key document is what makes two simultaneous submissions collide inside the transaction; the query on the
 * same day covers requests saved before the key documents existed.
 */
export async function createPermissionOnce(
  db: Firestore,
  collegeId: string,
  doc: NewPermission,
): Promise<{ id: string; status: PermissionRequestStatus; created: boolean }> {
  const college = db.collection("colleges").doc(collegeId);
  const requests = college.collection("permissionRequests");
  const keyRef = college.collection("permissionRequestKeys").doc(permissionKey(doc.uid, doc.date, doc.fromTime, doc.toTime));

  return db.runTransaction(async (tx) => {
    const keySnap = await tx.get(keyRef);
    const keyedId = keySnap.data()?.requestId as string | undefined;
    if (keyedId) {
      const prior = await tx.get(requests.doc(keyedId));
      const status = prior.data()?.status as PermissionRequestStatus | undefined;
      if (status && blocksResubmission(status)) return { id: prior.id, status, created: false };
    }
    const sameDay = await tx.get(requests.where("uid", "==", doc.uid).where("date", "==", doc.date));
    const twin = sameDay.docs.find((d) => {
      const r = d.data() as NewPermission;
      return r.fromTime === doc.fromTime && r.toTime === doc.toTime && blocksResubmission(r.status);
    });
    const ref = twin ? requests.doc(twin.id) : requests.doc();
    if (!twin) tx.set(ref, doc);
    tx.set(keyRef, { requestId: ref.id, uid: doc.uid, date: doc.date });
    return { id: ref.id, status: twin ? (twin.data() as NewPermission).status : doc.status, created: !twin };
  });
}
