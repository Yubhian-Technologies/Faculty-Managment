import type { Firestore } from "firebase-admin/firestore";
import { officeOnlyBlockers } from "@/lib/faculty/officeOnly";
import { markEndedAssignments } from "@/lib/teaching/assignmentSemester";
import { istDateKey } from "@/lib/attendance/istTime";

// What still points at a faculty / supporting staff member. On a Main college each item blocks Permanent Deletion
// (hand it over, or mark them Resigned / Retired). Finished-semester history does not block: names are stored on
// those records.

export interface DeletionBlocker { label: string; detail: string }

const OPEN_LEAVE = ["PENDING_ACCEPTANCE", "PENDING_HOD", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL", "PENDING_MANAGEMENT", "APPROVED"];

const millis = (v: unknown): number => v instanceof Date ? v.getTime() : (v as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;

export async function deletionBlockers(db: Firestore, collegeId: string, recordId: string, uid: string | null): Promise<DeletionBlocker[]> {
  const college = db.collection("colleges").doc(collegeId);
  const none = Promise.resolve(null);
  const [academic, inchargeByRecord, seats, headed, slots, cells, coordinating, leaves, collegeDoc] = await Promise.all([
    officeOnlyBlockers(db, collegeId, recordId, uid),
    // Older sections store the faculty record id instead of the login uid.
    college.collection("sections").where("facultyInchargeUid", "==", recordId).get(),
    uid ? college.collection("roleSeats").where("holderUid", "==", uid).get() : none,
    uid ? college.collection("departments").where("hodUid", "==", uid).get() : none,
    college.collection("timetableSlots").where("facultyId", "==", recordId).get(),
    uid ? college.collection("cells").where("headUid", "==", uid).get() : none,
    uid ? college.collection("cellCoordinators").where("uid", "==", uid).get() : none,
    uid ? college.collection("leaveRequests").where("status", "in", OPEN_LEAVE).get() : none,
    college.get(),
  ]);

  const out: DeletionBlocker[] = academic.map((b) => ({ label: b.label, detail: b.detail }));
  for (const d of inchargeByRecord.docs) out.push({ label: "Class in-charge", detail: [d.get("department"), d.get("name")].filter(Boolean).join(" ") });
  for (const d of seats?.docs ?? []) {
    if (d.get("isActive") !== false) out.push({ label: "Holds a post", detail: String(d.get("label") ?? d.get("departmentName") ?? "") });
  }
  for (const d of headed?.docs ?? []) out.push({ label: "HOD of a department", detail: String(d.get("name") ?? "") });

  const liveSlots = await markEndedAssignments(db, collegeId, slots.docs.map((d) => ({ ...(d.data() as { courseId?: string; year?: number | null; semester?: number | null; timetableSemester?: number | null; day?: string; sectionName?: string }) })));
  const current = liveSlots.filter((s) => !s.semesterEnded);
  if (current.length) out.push({ label: "Timetable periods", detail: `${current.length} period${current.length === 1 ? "" : "s"}` });

  for (const d of cells?.docs ?? []) if (d.get("status") !== "INACTIVE") out.push({ label: "Forum head", detail: String(d.get("name") ?? "") });
  for (const d of coordinating?.docs ?? []) if (d.get("active") !== false) out.push({ label: "Forum coordinator", detail: String(d.get("department") ?? "") });

  const today = istDateKey(new Date());
  for (const d of leaves?.docs ?? []) {
    const requests = (d.get("adjustmentRequests") as { assigneeUid?: string; status?: string }[] | undefined) ?? [];
    if (!requests.some((r) => r.assigneeUid === uid && r.status !== "DECLINED")) continue;
    if (istDateKey(new Date(millis(d.get("toDate")))) >= today) out.push({ label: "Substitute on a leave", detail: String(d.get("applicantName") ?? "") });
  }

  const locationId = String(collegeDoc.get("locationId") ?? "");
  if (uid && locationId) {
    const units = await db.collection("locations").doc(locationId).collection("functionalUnits").where("head.uid", "==", uid).get();
    for (const d of units.docs) out.push({ label: "Functional unit head", detail: String(d.get("name") ?? "") });
  }
  return out;
}
