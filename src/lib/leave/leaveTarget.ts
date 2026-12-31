import type { Firestore } from "firebase-admin/firestore";
import { departmentHasHod } from "@/lib/attendance/officeUnitsServer";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { resolveUnitRoute } from "@/lib/functionalUnits/leaveRoute";
import { resolveOfficeRoute } from "@/lib/officeUnits/server";
import { escalatePastHod, resolveApproverStages, resolveApproverStagesForHeldRoles, type LeaveApprovalRouting } from "@/lib/leave/approvalRouting";
import { splitLeaveDays } from "@/lib/leave/balanceEngine";
import { ownRequestRoles } from "@/lib/leave/officeSeat";
import type { LeaveApproverStage, LeaveTypeFull } from "@/types/leave";
import type { UnitRoute } from "@/types/functionalUnit";

/**
 * A supporting staff member in a Functional Unit: the unit head stands where the HOD would, also when they are in no
 * academic department (whose routing would otherwise skip the HOD step). A college that routes Supporting Staff to
 * someone else keeps that routing.
 */
export async function unitStagesForStaff(
  db: Firestore, collegeId: string, uid: string, routing: LeaveApprovalRouting | undefined,
  role: string, stages: LeaveApproverStage[],
): Promise<LeaveApproverStage[]> {
  if (role !== "COLLEGE_STAFF" || stages.includes("HOD")) return stages;
  const withHod = resolveApproverStages(routing, role, true);
  return withHod.includes("HOD") && (await resolveUnitRoute(db, collegeId, uid)) ? withHod : stages;
}

/**
 * Who a leave request goes to: the college's routing, then the escalations past the HOD. One rule for a new request,
 * an edited one and a waiting one moved after the routing changed.
 */
export async function resolveLeaveTarget(db: Firestore, collegeId: string, input: {
  uid: string;
  routing: LeaveApprovalRouting | undefined;
  heldRoles: readonly string[];
  fallbackRole: string;
  department: string | undefined;
  leaveType: LeaveTypeFull | null | undefined;
  totalDays: number;
  year: number;
}): Promise<{ stages: LeaveApproverStage[]; unitRoute: UnitRoute | null }> {
  const { uid, leaveType, totalDays } = input;
  const own = await ownRequestRoles(db, collegeId, uid, input.heldRoles, input.fallbackRole);
  let stages = resolveApproverStagesForHeldRoles(input.routing, own.heldRoles, own.role, await departmentHasHod(db, collegeId, input.department));
  // An office unit whose settings name its head or the College Office: they stand where the HOD would.
  const office = await resolveOfficeRoute(db, collegeId, uid);
  if (office) stages = ["HOD"];
  else stages = await unitStagesForStaff(db, collegeId, uid, input.routing, own.role, stages);
  // A type can force escalation past HOD - either a request that's simply too long, or (a balance preview, since nothing
  // is reserved at submission) one whose Loss-of-Pay exposure is too high for an HOD to sign off alone.
  if (stages.includes("HOD") && leaveType && !leaveType.rules.unlimited) {
    const tooLong = leaveType.rules.escalateAfterDays !== undefined && totalDays > leaveType.rules.escalateAfterDays;
    let tooMuchLop = false;
    if (!tooLong && leaveType.rules.maxLopDaysBeforeEscalation !== undefined) {
      const preview = await splitLeaveDays(db, collegeId, uid, leaveType, input.year, totalDays);
      tooMuchLop = preview.lopDays > leaveType.rules.maxLopDaysBeforeEscalation;
    }
    if (tooLong || tooMuchLop) stages = escalatePastHod(stages);
  }
  // A Functional Unit member: the HOD's part is their unit head's (wins over Office-Only).
  const unitRoute = stages.includes("HOD") ? office ?? await resolveUnitRoute(db, collegeId, uid) : null;
  // Office-Only Faculty (lib/faculty/officeOnly.ts): their leave skips the HOD and goes to the Principal.
  if (stages.includes("HOD") && !unitRoute && await officeOnlyBlock(db, collegeId, { uid })) stages = escalatePastHod(stages);
  return { stages, unitRoute };
}
