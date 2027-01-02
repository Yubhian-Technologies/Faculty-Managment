import type { Firestore } from "firebase-admin/firestore";
import { departmentHasHod } from "@/lib/attendance/officeUnitsServer";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { resolvePostTarget, type LeavePostRouting } from "@/lib/leave/postRouting";
import { resolveUnitRoute } from "@/lib/functionalUnits/leaveRoute";
import { resolveOfficeRoute } from "@/lib/officeUnits/server";
import { escalatePastHod, resolveApproverStages, resolveApproverStagesForHeldRoles, type LeaveApprovalRouting } from "@/lib/leave/approvalRouting";
import { splitLeaveDays } from "@/lib/leave/balanceEngine";
import { ownRequestRoles } from "@/lib/leave/officeSeat";
import { parentHeadUids } from "@/lib/departments/hodTree";
import { getDepartmentHeadUids } from "@/lib/notify";
import type { ApproverPost, LeaveApproverStage, LeaveForwardTarget, LeaveTypeFull } from "@/types/leave";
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
 * Who stands at the HOD step to forward this person's leave: their unit head, or the department's HOD. Null = nobody
 * there, only the person themselves, or only the approver, so the request goes straight to the approver.
 */
async function hodForwarder(
  db: Firestore, collegeId: string, uid: string, department: string | undefined, approverUid: string | null,
): Promise<{ unitRoute: UnitRoute | null } | null> {
  const unitRoute = (await resolveOfficeRoute(db, collegeId, uid)) ?? (await resolveUnitRoute(db, collegeId, uid));
  if (unitRoute) return unitRoute.headUid && unitRoute.headUid === approverUid ? null : { unitRoute };
  if (!(await departmentHasHod(db, collegeId, department)) || (await officeOnlyBlock(db, collegeId, { uid }))) return null;
  const heads = [...(await getDepartmentHeadUids(db, collegeId, department)), ...(await parentHeadUids(db, collegeId, department ?? ""))];
  return heads.some((h) => h !== uid && h !== approverUid) ? { unitRoute: null } : null;
}

/**
 * Who a leave request goes to: the college's routing, then the escalations past the HOD. One rule for a new request,
 * an edited one and a waiting one moved after the routing changed.
 */
export async function resolveLeaveTarget(db: Firestore, collegeId: string, input: {
  uid: string;
  routing: LeaveApprovalRouting | undefined;
  /** Approval by post; wins over the role routing, office units and Functional Units. */
  postRouting?: LeavePostRouting;
  heldRoles: readonly string[];
  fallbackRole: string;
  department: string | undefined;
  leaveType: LeaveTypeFull | null | undefined;
  totalDays: number;
  year: number;
}): Promise<{ stages: LeaveApproverStage[]; unitRoute: UnitRoute | null; approverPost?: ApproverPost; autoApproval?: string; forwardTo?: LeaveForwardTarget }> {
  const { uid, leaveType, totalDays } = input;
  const own = await ownRequestRoles(db, collegeId, uid, input.heldRoles, input.fallbackRole);
  const post = await resolvePostTarget(db, collegeId, uid, own.heldRoles, input.postRouting);
  if (post?.kind === "POST") return { stages: [post.stage], unitRoute: null, approverPost: post.approverPost };
  if (post?.kind === "FORWARD") {
    const { to, by } = post;
    if (by !== "HOD") return { stages: [by.stage], unitRoute: null, approverPost: by.approverPost, forwardTo: to };
    const hod = await hodForwarder(db, collegeId, uid, input.department, post.approverUid);
    if (hod) return { stages: ["HOD"], unitRoute: hod.unitRoute, forwardTo: to };
    return { stages: [to.stage], unitRoute: null, ...(to.approverPost ? { approverPost: to.approverPost } : {}) };
  }
  if (post?.kind === "VACANT") return { stages: ["PRINCIPAL"], unitRoute: null };
  // Approved on submission: the role routing still says who decides what cannot be approved that way ("Other").
  const auto = post?.kind === "AUTO" ? { autoApproval: post.title } : {};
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
  return { stages, unitRoute, ...auto };
}
