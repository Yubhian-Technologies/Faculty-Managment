// Guards for the exam fee routes. Every one refuses while the Super Admin has the college switched off.
import type { Firestore } from "firebase-admin/firestore";
import { actorName } from "@/lib/examResults/store";
import { PaymentError } from "@/lib/payments/server";
import { examFeeEnabled } from "./enabled";

export async function requireExamFeeOn(db: Firestore, collegeId: string): Promise<void> {
  if (!(await examFeeEnabled(db, collegeId))) throw new PaymentError("Exam fee payments are not switched on for this college.", 403);
}

/** The Exam Cell member acting, once the route has checked the role. Refuses while the college is switched off. */
export async function examFeeCell(db: Firestore, session: { uid: string; collegeId: string }) {
  await requireExamFeeOn(db, session.collegeId);
  return { collegeId: session.collegeId, actor: { uid: session.uid, name: await actorName(db, session.collegeId, session.uid) } };
}
