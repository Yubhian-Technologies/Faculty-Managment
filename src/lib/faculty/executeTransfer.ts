import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { getDepartmentHeadUids, notify } from "@/lib/notify";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { rerouteOwnerRecords } from "@/lib/research/rerouteOwnerRecords";
import { retagPersonRecords, nextDepartmentHistory, type DepartmentHistoryEntry } from "@/lib/faculty/transfer";
import { dmy } from "@/lib/utils";

// The one way a faculty member changes department: used by the office transfer and by an accepted HOD request.
// The caller has already checked who may do it and that nothing blocks it (transferBlockers).

export interface ExecuteTransferInput {
  db: Firestore;
  collegeId: string;
  facultyId: string;
  from: { department: string };
  to: { department: string; departmentId: string };
  /** YYYY-MM-DD */
  effectiveDate: string;
  reason: string;
  actor: { uid: string; name: string };
}

/** Throws "CHANGED" when the person is no longer in `from`. */
export async function executeTransfer(input: ExecuteTransferInput): Promise<void> {
  const { db, collegeId, facultyId, from, to, effectiveDate, reason, actor } = input;
  const college = db.collection("colleges").doc(collegeId);
  const ref = college.collection("facultyMembers").doc(facultyId);
  const f = (await ref.get()).data() as { name?: string; legalName?: string; honorific?: string; userUid?: string } | undefined;
  if (!f) throw new Error("CHANGED");
  const uid = f.userUid ?? null;
  const userRef = uid ? college.collection("users").doc(uid) : null;
  await db.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    const userSnap = userRef ? await tx.get(userRef) : null;
    const cur = fresh.data() as { department?: string; departmentId?: string; departmentHistory?: DepartmentHistoryEntry[] };
    if ((cur.department ?? "").trim() !== from.department) throw new Error("CHANGED");
    const history = nextDepartmentHistory(cur.departmentHistory, { department: from.department, departmentId: cur.departmentId }, to, effectiveDate, { byName: actor.name, reason });
    tx.update(ref, { department: to.department, departmentId: to.departmentId, departmentHistory: history, orderRank: FieldValue.delete(), updatedAt: new Date() });
    if (userRef && userSnap?.exists) tx.update(userRef, { department: to.department, ...(userSnap.get("departmentId") !== undefined ? { departmentId: to.departmentId } : {}), updatedAt: new Date() });
  });
  await finishTransfer(input);
}

/** What follows the move itself (safe to run again): records, research, notifications, audit. */
export async function finishTransfer({ db, collegeId, facultyId, from, to, effectiveDate, reason, actor }: ExecuteTransferInput): Promise<void> {
  const college = db.collection("colleges").doc(collegeId);
  const f = (await college.collection("facultyMembers").doc(facultyId).get()).data() as { name?: string; legalName?: string; honorific?: string; userUid?: string } | undefined;
  if (!f) return;
  const uid = f.userUid ?? null;

  // Their attendance, leave and permissions move with them (originals kept in departmentBeforeTransfer).
  const retagged = uid ? await retagPersonRecords(db, collegeId, uid, from.department, to.department).catch((e) => { console.error("[faculty/transfer retag]", e); return 0; }) : 0;
  // Their research records still waiting for review follow them: to the new department's R&D Coordinator.
  const research = uid ? await rerouteOwnerRecords(db, collegeId, uid).catch((e) => { console.error("[faculty/transfer research]", e); return 0; }) : 0;
  const name = facultyDisplayName(f) || f.name || "";
  const message = `${name} moves from ${from.department} to ${to.department} from ${dmy(effectiveDate)}${reason ? ` (${reason})` : ""}. Their attendance, leave and permissions, earlier ones included, now show under ${to.department}; nothing is deleted.${research ? ` ${research} research record${research === 1 ? "" : "s"} waiting for review now go to ${to.department}'s R&D Coordinator.` : ""}`;
  if (uid) await notify(db, collegeId, uid, "FACULTY_TRANSFERRED", "Department Changed", message, "/panel/profile").catch(() => undefined);
  for (const dept of [from.department, to.department]) {
    for (const hod of await getDepartmentHeadUids(db, collegeId, dept).catch(() => [] as string[])) {
      if (hod !== uid) await notify(db, collegeId, hod, "FACULTY_TRANSFERRED", "Faculty Transferred", message, "/hod/faculty").catch(() => undefined);
    }
  }
  await writeAuditLogSafe(db, collegeId, {
    action: "FACULTY_TRANSFERRED", performedBy: actor.uid, performedByName: actor.name, targetId: facultyId,
    details: { name, researchRecordsMoved: research, recordsMovedToNewDepartment: retagged, from: from.department, to: to.department, effectiveFrom: effectiveDate, reason },
  });
}
