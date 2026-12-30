import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { getDepartmentHeadUids, notify } from "@/lib/notify";
import { canMarkStatus } from "@/lib/faculty/officeOnly";
import { nextDepartmentHistory, retagPersonRecords, type DepartmentHistoryEntry } from "@/lib/faculty/transfer";
import { staffGroupOf } from "@/lib/supportingStaff/staffGroup";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { dmy } from "@/lib/utils";

// Supporting Staff department transfer: the same move as a faculty transfer (lib/faculty/transfer.ts, executeTransfer.ts)
// for a Department-group staff member. Only the link between the person and their department changes (the record's
// `department` and the login's mirror of it). Attendance, leave and permissions follow them under the new department
// (originals kept in `departmentBeforeTransfer`); nothing is deleted. The old department's dates stay in `departmentHistory`.
// Only DEPARTMENT staff move this way: a College / Admin person belongs to an office unit, not to an academic department.

export type StaffTransferRec = {
  legalName?: string; nameAsPerPan?: string; department?: string; departmentId?: string; designation?: string; employeeId?: string;
  mobileNo?: string; email?: string; collegeEmail?: string; userUid?: string; status?: string; staffGroup?: string; staffCategory?: string;
  departmentHistory?: DepartmentHistoryEntry[];
};

/** Active (not resigned / retired / inactive) and in a department, so a transfer applies. */
export const isTransferableStaff = (r: StaffTransferRec) => staffGroupOf(r) === "DEPT" && canMarkStatus(r.status);

export const staffNameOf = (r: StaffTransferRec) => supportingStaffDisplayName(r) || "";

export interface ExecuteStaffTransferInput {
  db: Firestore;
  collegeId: string;
  staffId: string;
  from: { department: string };
  to: { department: string; departmentId: string };
  /** YYYY-MM-DD */
  effectiveDate: string;
  reason: string;
  actor: { uid: string; name: string };
}

/** Throws "CHANGED" when the person is no longer in `from`. The caller has already checked who may do it and the blockers. */
export async function executeStaffTransfer(input: ExecuteStaffTransferInput): Promise<void> {
  const { db, collegeId, staffId, from, to, effectiveDate, reason, actor } = input;
  const college = db.collection("colleges").doc(collegeId);
  const ref = college.collection("supportingStaff").doc(staffId);
  const rec = (await ref.get()).data() as StaffTransferRec | undefined;
  if (!rec) throw new Error("CHANGED");
  const uid = rec.userUid ?? null;
  const userRef = uid ? college.collection("users").doc(uid) : null;
  await db.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    const userSnap = userRef ? await tx.get(userRef) : null;
    const cur = (fresh.data() ?? {}) as StaffTransferRec;
    if ((cur.department ?? "").trim() !== from.department) throw new Error("CHANGED");
    const history = nextDepartmentHistory(cur.departmentHistory, { department: from.department, departmentId: cur.departmentId }, to, effectiveDate, { byName: actor.name, reason });
    tx.update(ref, {
      department: to.department, ...(cur.departmentId !== undefined ? { departmentId: to.departmentId } : {}),
      departmentHistory: history, orderRank: FieldValue.delete(), updatedAt: new Date(),
    });
    if (userRef && userSnap?.exists) {
      tx.update(userRef, { department: to.department, ...(userSnap.get("departmentId") !== undefined ? { departmentId: to.departmentId } : {}), updatedAt: new Date() });
    }
  });
  await finishStaffTransfer(input);
}

/** What follows the move itself (safe to run again): records, notifications, audit. */
export async function finishStaffTransfer({ db, collegeId, staffId, from, to, effectiveDate, reason, actor }: ExecuteStaffTransferInput): Promise<void> {
  const college = db.collection("colleges").doc(collegeId);
  const rec = (await college.collection("supportingStaff").doc(staffId).get()).data() as StaffTransferRec | undefined;
  if (!rec) return;
  const uid = rec.userUid ?? null;

  // Their attendance, leave and permissions move with them (originals kept in departmentBeforeTransfer).
  const retagged = uid ? await retagPersonRecords(db, collegeId, uid, from.department, to.department).catch((e) => { console.error("[supporting-staff/transfer retag]", e); return 0; }) : 0;
  const name = staffNameOf(rec);
  const message = `${name} moves from ${from.department} to ${to.department} from ${dmy(effectiveDate)}${reason ? ` (${reason})` : ""}. Their attendance, leave and permissions, earlier ones included, now show under ${to.department}; nothing is deleted.`;
  if (uid) await notify(db, collegeId, uid, "STAFF_TRANSFERRED", "Department Changed", message, "/college-staff/profile").catch(() => undefined);
  for (const dept of [from.department, to.department]) {
    for (const hod of await getDepartmentHeadUids(db, collegeId, dept).catch(() => [] as string[])) {
      if (hod !== uid) await notify(db, collegeId, hod, "STAFF_TRANSFERRED", "Staff Transferred", message, "/hod/supporting-staff").catch(() => undefined);
    }
  }
  await writeAuditLogSafe(db, collegeId, {
    action: "STAFF_TRANSFERRED", performedBy: actor.uid, performedByName: actor.name, targetId: staffId,
    details: { name, recordsMovedToNewDepartment: retagged, from: from.department, to: to.department, effectiveFrom: effectiveDate, reason },
  });
}

/** HOD request (colleges/{c}/supportingStaffTransferRequests): nothing changes until the target department's HOD accepts. */
export interface StaffTransferRequest {
  staffId: string;
  staffName: string;
  fromDepartment: string;
  toDepartment: string;
  toDepartmentId: string;
  reason: string;
  status: "PENDING" | "PROCESSING" | "ACCEPTED" | "REJECTED" | "CANCELLED";
  requestedBy: string;
  requestedByName: string;
  requestedAt: Date;
  decidedByName?: string;
  decisionNote?: string;
}
