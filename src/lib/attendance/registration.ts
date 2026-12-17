import type { Firestore } from "firebase-admin/firestore";

// Face-registration timestamp for a person, resolved the same way self
// check-in does (see /api/college/attendance/face-registration / resolveOwnDocRef):
// faculty (including faculty holding an HOD or other seat) store it on their
// facultyMembers doc, while standalone HOD/Principal/Vice Principal accounts
// store it directly on users/{uid}.
export async function resolveFaceRegisteredAt(
  db: Firestore,
  collegeId: string,
  uid: string,
  role: string
): Promise<Date | null> {
  const collegeRef = db.collection("colleges").doc(collegeId);

  const facultySnap = await collegeRef.collection("facultyMembers").where("userUid", "==", uid).limit(1).get();
  const facultyData = facultySnap.docs[0]?.data() as { faceRegisteredAt?: FirebaseFirestore.Timestamp } | undefined;
  if (facultyData?.faceRegisteredAt) return facultyData.faceRegisteredAt.toDate();
  if (role === "PANEL_MEMBER" && !facultySnap.empty) return null;

  const snap = await collegeRef.collection("users").doc(uid).get();
  const data = snap.data() as { faceRegisteredAt?: FirebaseFirestore.Timestamp } | undefined;
  return data?.faceRegisteredAt ? data.faceRegisteredAt.toDate() : null;
}
