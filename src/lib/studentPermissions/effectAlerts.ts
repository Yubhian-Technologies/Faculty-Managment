import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { notify } from "@/lib/notify";
import { approversOf, summary } from "./notifications";
import { claim } from "./proofReminders";
import { PERMISSION_KIND, type PermissionPayload } from "./types";
import { store } from "./wiring";

// A decision whose attendance update keeps failing is retried by the sweep; if it still fails, nobody would know unless
// they happened to open the card. The department's HOD (who can press Retry) is told once per request. Run AFTER the retry.
export async function alertFailedEffects(db: Firestore, collegeId: string, today: string = istDateKey()): Promise<number> {
  const stuck = await store(db).listEffectFailed<PermissionPayload>(collegeId, PERMISSION_KIND, 20);
  let sent = 0;
  for (const req of stuck) {
    if (req.effectStatus !== "FAILED" || !(await claim(db, collegeId, req.id, "effect", today))) continue;
    const message = `${req.requesterName}: ${summary(req.payload)} - attendance already recorded could not be updated. Open the request and choose Retry.`;
    for (const uid of await approversOf(db, collegeId, "HOD", req)) {
      await notify(db, collegeId, uid, "STUDENT_PERMISSION_ATTENDANCE_FAILED", "Attendance not updated for a permission", message, "/hod/student-permissions");
      sent += 1;
    }
  }
  return sent;
}
