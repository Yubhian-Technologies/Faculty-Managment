import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { notify } from "@/lib/notify";
import { REVIEWABLE_MODULES, resolveSubmissionRoute } from "@/lib/research/coordinatorReview";

// Server only (kept apart from coordinatorReview.ts, which browser pages import).

/**
 * After a faculty member moves to another department: their research records still waiting for review (waiting with
 * the old coordinator, or forwarded to R&D but not yet decided) go to the NEW department's coordinator, or stay with
 * R&D when that department has none. Decided records (approved / rejected) and everything already recorded are left
 * as they are. Best-effort - the transfer never fails because of it. Returns how many records moved.
 */
export async function rerouteOwnerRecords(db: Firestore, collegeId: string, ownerUid: string): Promise<number> {
  const college = db.collection("colleges").doc(collegeId);
  const route = await resolveSubmissionRoute(db, collegeId, ownerUid, false);
  const fields: Record<string, unknown> = {
    status: route.status,
    updatedAt: new Date(),
    ...(route.reviewDepartment ? { reviewDepartment: route.reviewDepartment } : { reviewDepartment: FieldValue.delete() }),
    coordinatorUid: route.coordinatorUid ?? FieldValue.delete(),
  };
  const moves: FirebaseFirestore.DocumentReference[] = [];
  for (const cfg of Object.values(REVIEWABLE_MODULES)) {
    const col = college.collection(cfg.collection);
    const [byUid, byId] = await Promise.all([col.where("uid", "==", ownerUid).get(), col.doc(ownerUid).get()]);
    const docs = [...byUid.docs, ...(byId.exists && !byUid.docs.some((d) => d.id === byId.id) ? [byId] : [])];
    for (const d of docs) {
      const r = d.data() as { status?: string; reviewedAt?: unknown; uid?: string } | undefined;
      if (!r || (r.uid && r.uid !== ownerUid)) continue;
      if ((r.status !== "PENDING" && r.status !== "COORDINATOR_REVIEW") || r.reviewedAt) continue;
      moves.push(d.ref);
    }
  }
  for (let i = 0; i < moves.length; i += 400) {
    const batch = db.batch();
    for (const ref of moves.slice(i, i + 400)) batch.update(ref, fields);
    await batch.commit();
  }
  if (moves.length > 0 && route.status === "COORDINATOR_REVIEW" && route.coordinatorUid) {
    await notify(db, collegeId, route.coordinatorUid, "RESEARCH_PENDING_VERIFICATION", "Records are waiting for your review",
      `${moves.length} research record${moves.length === 1 ? "" : "s"} of a faculty member who joined your department wait in To review.`, "/rnd-coordinator");
  }
  return moves.length;
}
