import type { Firestore } from "firebase-admin/firestore";
import type { StudentRecord } from "@/types";

// Reads of one or several student records, with their document id. Used by every feature that acts for a student.

export async function loadStudentByUid(db: Firestore, collegeId: string, uid: string) {
  const snap = await db.collection("colleges").doc(collegeId).collection("students").where("uid", "==", uid).limit(1).get();
  return snap.empty ? null : { ...(snap.docs[0].data() as StudentRecord), id: snap.docs[0].id };
}

export async function loadStudentsByIds(db: Firestore, collegeId: string, ids: string[]) {
  const col = db.collection("colleges").doc(collegeId).collection("students");
  const snaps = await db.getAll(...ids.map((id) => col.doc(id)));
  return snaps.filter((s) => s.exists).map((s) => ({ ...(s.data() as StudentRecord), id: s.id }));
}
