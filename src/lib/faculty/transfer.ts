import type { Firestore } from "firebase-admin/firestore";

// Faculty transfer: moves ONE faculty member from one department to another from today.
// Only the link between the person and their department changes (facultyMembers.department / departmentId and the
// login's mirror of it). Everything already recorded - timetable slots, teaching assignments, attendance, leave,
// permissions, sections, students, marks - keeps the department it was recorded under. The old department's dates
// are kept in `departmentHistory`.

export interface DepartmentHistoryEntry {
  department: string;
  departmentId?: string;
  /** YYYY-MM-DD the person began in this department; null when it is not known (before transfers were recorded). */
  from: string | null;
  /** YYYY-MM-DD the person left it; null while they are in it. */
  to: string | null;
  byName?: string;
  reason?: string;
}

const same = (a?: string | null, b?: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** The history after moving to `toDepartment` on `date`: the open entry is closed, a new open one added. */
export function nextDepartmentHistory(
  history: DepartmentHistoryEntry[] | undefined,
  current: { department: string; departmentId?: string },
  to: { department: string; departmentId?: string },
  date: string,
  by: { byName?: string; reason?: string } = {},
): DepartmentHistoryEntry[] {
  const list = (history ?? []).map((h) => ({ ...h }));
  const open = [...list].reverse().find((h) => h.to == null);
  if (open) open.to = date;
  else list.push({ department: current.department, ...(current.departmentId ? { departmentId: current.departmentId } : {}), from: null, to: date });
  list.push({ department: to.department, ...(to.departmentId ? { departmentId: to.departmentId } : {}), from: date, to: null, ...(by.byName ? { byName: by.byName } : {}), ...(by.reason ? { reason: by.reason } : {}) });
  return list.slice(-30);
}

export interface TransferBlocker { kind: string; label: string; detail: string }

/**
 * What must be handed over first: a post (HOD, Department Office, R&D Coordinator ...) in the department they are leaving.
 * Nothing else blocks a transfer - classes, attendance, leave and students stay exactly as recorded.
 */
export async function transferBlockers(db: Firestore, collegeId: string, uid: string | null, fromDepartment: string, fromDepartmentId?: string): Promise<TransferBlocker[]> {
  if (!uid) return [];
  const seats = await db.collection("colleges").doc(collegeId).collection("roleSeats").where("holderUid", "==", uid).get();
  const out: TransferBlocker[] = [];
  for (const d of seats.docs) {
    const s = d.data() as { isActive?: boolean; label?: string; departmentName?: string; departmentId?: string };
    if (s.isActive === false) continue;
    const inDept = (!!s.departmentId && !!fromDepartmentId && s.departmentId === fromDepartmentId) || same(s.departmentName, fromDepartment);
    if (inDept) out.push({ kind: "POST", label: "Holds a post in this department - change it in Role Assignments first", detail: s.label ?? s.departmentName ?? "" });
  }
  return out;
}

/** Records that carry the person's department beside their own login id: [collection, field holding the login id]. */
const RECORDS_BY_PERSON: [string, string][] = [
  ["attendanceRecords", "facultyId"],
  ["leaveRequests", "uid"],
  ["permissionRequests", "uid"],
  ["attendancePermissions", "uid"],
];

/**
 * After a transfer the person's attendance, leave and permissions show under the NEW department, whole history
 * included, so every department view follows them. Nothing is deleted: each record keeps the department it was
 * recorded under in `departmentBeforeTransfer` (the first one is never overwritten by a later transfer).
 * Only records currently filed under the department they left are touched. Returns how many were updated.
 */
export async function retagPersonRecords(db: Firestore, collegeId: string, uid: string, from: string, to: string): Promise<number> {
  const college = db.collection("colleges").doc(collegeId);
  let n = 0;
  for (const [collection, field] of RECORDS_BY_PERSON) {
    const snap = await college.collection(collection).where(field, "==", uid).get();
    const mine = snap.docs.filter((d) => same(String(d.get("department") ?? ""), from));
    for (let i = 0; i < mine.length; i += 400) {
      const batch = db.batch();
      for (const d of mine.slice(i, i + 400)) {
        const patch: Record<string, unknown> = { department: to };
        if (d.get("departmentBeforeTransfer") === undefined) patch.departmentBeforeTransfer = from;
        batch.update(d.ref, patch);
      }
      await batch.commit();
    }
    n += mine.length;
  }
  return n;
}
