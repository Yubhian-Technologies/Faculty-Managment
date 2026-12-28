import type { Firestore } from "firebase-admin/firestore";
import { EMPLOYEE_CATEGORY_VALUES } from "@/types/core";
import { facultyGroupOf, type FacultyGroup } from "@/lib/faculty/facultyGroup";
import { officeOnlyBlockers } from "@/lib/faculty/officeOnly";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { istDateKey } from "@/lib/attendance/istTime";

// Read-only check of one college's faculty records before the Faculty Group restrictions go live
// (lib/faculty/facultyGroup.ts). Writes nothing. Run by scripts/audit-faculty-groups.mts.

export interface GroupAuditRow {
  facultyId: string; employeeId: string; name: string; department: string; designation: string;
  status: string; employeeCategory: string; employmentType: string; group: FacultyGroup;
  /** What someone has to look at before the restrictions apply to this person. */
  flags: string[];
}

// Left the college: no restriction matters to them.
const EXITED = new Set(["RESIGNED", "RETIRED"]);
const CLOSED_LEAVE = new Set(["REJECTED", "CANCELLED", "REVOKED", "EXPIRED"]);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export async function auditFacultyGroups(db: Firestore, collegeId: string, today = istDateKey(new Date())): Promise<GroupAuditRow[]> {
  const college = db.collection("colleges").doc(collegeId);
  const snap = await college.collection("facultyMembers").get();
  const rows: GroupAuditRow[] = [];
  for (const d of snap.docs) {
    const f = d.data() as Record<string, unknown>;
    const status = text(f.status);
    if (EXITED.has(status)) continue;
    const employeeCategory = text(f.employeeCategory);
    const employmentType = text(f.employmentType);
    const designation = text(f.designation);
    const group = facultyGroupOf(f);
    const flags: string[] = [];

    if (!employeeCategory) {
      flags.push(employmentType ? `No Employee Category. Old Employment Type: ${employmentType}` : "No Employee Category");
    } else if (!(EMPLOYEE_CATEGORY_VALUES as string[]).includes(employeeCategory)) {
      flags.push(`Unknown Employee Category: ${employeeCategory}`);
    }
    if (/visiting|adjunct/i.test(designation) && (!employeeCategory || employeeCategory === "REGULAR")) {
      flags.push("Designation says Visiting / Adjunct but the category does not");
    }

    if (group !== "DEPT") {
      const uid = text(f.userUid) || null;
      for (const b of await officeOnlyBlockers(db, collegeId, d.id, uid)) flags.push(`Holds ${b.label}: ${b.detail}`);
      if (uid) {
        const user = await college.collection("users").doc(uid).get();
        const seats = (user.get("seatRoles") as string[] | undefined) ?? [];
        const role = text(user.get("role"));
        if (role && role !== "PANEL_MEMBER") flags.push(`Signs in as ${role}: keeps check-in and leave requests`);
        else if (seats.length) flags.push(`Holds a post (${seats.join(", ")}): check whether check-in should stay`);
        const leaves = await REQUESTS_COL(collegeId, db).where("uid", "==", uid).get();
        for (const l of leaves.docs) {
          const state = text(l.get("status"));
          const to = (l.get("toDate") as { toDate?: () => Date } | undefined)?.toDate?.();
          if (CLOSED_LEAVE.has(state) || !to || istDateKey(to) < today) continue;
          flags.push(state === "APPROVED" ? `Approved leave up to ${istDateKey(to)}` : `Leave request still open (${state})`);
        }
      }
    }

    rows.push({
      facultyId: d.id, employeeId: text(f.employeeId), name: text(f.legalName) || text(f.name),
      department: text(f.department), designation, status, employeeCategory, employmentType, group, flags,
    });
  }
  return rows.sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
}
