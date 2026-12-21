import type { Firestore } from "firebase-admin/firestore";
import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { draftFacultyIds } from "@/lib/timetable/draftAccess";
import { allocationFields, requestAllocations } from "@/lib/teaching/requestAllocations";
import type { DraftSlot, FacultyAssignmentRequest } from "@/types";

/**
 * Propagates a faculty member's updated display name across all live denormalized copies:
 * `teachingAssignments`, `timetableSlots`, `sections.facultyInchargeName`, `timetableDrafts`,
 * and `facultyAssignmentRequests`, then invalidates `facultySlots` cache.
 */
export async function cascadeFacultyDisplayName(
  db: Firestore,
  collegeId: string,
  facultyDocId: string,
  newName: string,
  inchargeUidCandidates: string[],
  now: Date = new Date(),
): Promise<void> {
  const collegeRef = db.collection("colleges").doc(collegeId);

  const [assignmentsSnap, slotsSnap, draftsSnap, reqByListSnap, reqByFirstSnap, reqProposedSnap, reqFromSnap, sectionsSnap] =
    await Promise.all([
      collegeRef.collection("teachingAssignments").where("facultyId", "==", facultyDocId).get(),
      collegeRef.collection("timetableSlots").where("facultyId", "==", facultyDocId).get(),
      collegeRef.collection("timetableDrafts").where("facultyIds", "array-contains", facultyDocId).get(),
      collegeRef.collection("facultyAssignmentRequests").where("allocatedFacultyIds", "array-contains", facultyDocId).get(),
      collegeRef.collection("facultyAssignmentRequests").where("allocatedFacultyId", "==", facultyDocId).get(),
      collegeRef.collection("facultyAssignmentRequests").where("proposedFacultyId", "==", facultyDocId).get(),
      collegeRef.collection("facultyAssignmentRequests").where("replaceFromFacultyId", "==", facultyDocId).get(),
      inchargeUidCandidates.length > 0
        ? collegeRef.collection("sections").where("facultyInchargeUid", "in", inchargeUidCandidates.slice(0, 10)).get()
        : Promise.resolve(null),
    ]);

  const ops: Array<{ ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }> = [];
  for (const doc of assignmentsSnap.docs) ops.push({ ref: doc.ref, data: { facultyName: newName, updatedAt: now } });
  for (const doc of slotsSnap.docs) ops.push({ ref: doc.ref, data: { facultyName: newName, updatedAt: now } });

  for (const doc of draftsSnap.docs) {
    const slots = (doc.data() as { slots?: DraftSlot[] }).slots;
    if (!slots?.some((s) => s.facultyId === facultyDocId && s.facultyName !== newName)) continue;
    const nextSlots = slots.map((s) => (s.facultyId === facultyDocId ? { ...s, facultyName: newName } : s));
    ops.push({ ref: doc.ref, data: { slots: nextSlots, facultyIds: draftFacultyIds(nextSlots), updatedAt: now } });
  }

  const reqDocs = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
  for (const snap of [reqByListSnap, reqByFirstSnap, reqProposedSnap, reqFromSnap]) {
    for (const d of snap.docs) reqDocs.set(d.id, d);
  }
  for (const doc of reqDocs.values()) {
    const r = doc.data() as FacultyAssignmentRequest & { proposedFacultyId?: string; proposedFacultyName?: string; replaceFromFacultyId?: string; replaceFromFacultyName?: string };
    const patch: Record<string, unknown> = {};
    const allocs = requestAllocations(r);
    if (allocs.some((a) => a.facultyId === facultyDocId && a.facultyName !== newName)) {
      const nextAllocs = allocs.map((a) => (a.facultyId === facultyDocId ? { ...a, facultyName: newName } : a));
      Object.assign(patch, allocationFields(nextAllocs));
    }
    if (r.proposedFacultyId === facultyDocId && r.proposedFacultyName !== newName) {
      patch.proposedFacultyName = newName;
    }
    if (r.replaceFromFacultyId === facultyDocId && r.replaceFromFacultyName !== newName) {
      patch.replaceFromFacultyName = newName;
    }
    if (Object.keys(patch).length > 0) {
      ops.push({ ref: doc.ref, data: { ...patch, updatedAt: now } });
    }
  }

  if (sectionsSnap) {
    for (const doc of sectionsSnap.docs) ops.push({ ref: doc.ref, data: { facultyInchargeName: newName, updatedAt: now } });
  }

  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + 400)) batch.update(op.ref, op.data);
    await batch.commit();
  }

  expireFacultySlots(collegeId);
}
