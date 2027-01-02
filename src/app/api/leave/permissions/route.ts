export const dynamic = "force-dynamic";

import { attachRequesterContact } from "@/lib/leave/approvalCard";
import { excuseLateCheckInByPermission } from "@/lib/attendance/shortPermissionLate";
import { isOfficeManaged, OFFICE_MANAGED_MESSAGE } from "@/lib/faculty/officeManaged";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { departmentHasHod } from "@/lib/attendance/officeUnitsServer";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { canAccessLeaveProfile } from "@/lib/leave/access";
import { loadCollegeSettings } from "@/lib/firestore/collegeSettings";
import { categoriesByUid } from "@/lib/leave/requesterCategory";
import { resolveEmployeeIdentity } from "@/lib/leave/identity";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { leadershipPostOf } from "@/lib/roles/leadershipPosts";
import { resolveApproverStages, approverStageToStatus, canDecideStage, waitingStages } from "@/lib/leave/approvalRouting";
import { ownRequestRoles } from "@/lib/leave/officeSeat";
import { notifyPermissionRequested } from "@/lib/leave/permissionNotify";
import { createPermissionOnce } from "@/lib/leave/permissionCreate";
import { resolveOfficeRoute } from "@/lib/officeUnits/server";
import { resolveUnitRoute } from "@/lib/functionalUnits/leaveRoute";
import { unitStagesForStaff } from "@/lib/leave/leaveTarget";
import { PENDING_PERMISSION_STATUSES, type PermissionRequest, type PermissionRequestStatus } from "@/types/permission";

const COL = "permissionRequests";

// Same roles the leave routes accept - anyone who can ask for leave can ask
// for a late-attendance permission.
const REQUESTER_ROLES = [
  "PANEL_MEMBER", "HOD", "VICE_PRINCIPAL", "PRINCIPAL",
  "COLLEGE_OFFICE", "COLLEGE_STAFF", "ACCOUNTS", "FINANCE", "ACADEMICS", "IQAC_COORDINATOR",
  "T_AND_P", "R_AND_D", "LIBRARY", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT",
] as const;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/**
 * GET ?scope=mine        - the caller's own permissions, newest first
 *     ?scope=approvals   - the ones waiting on the caller to decide
 *
 * Sorted in memory rather than with .orderBy() next to a .where() on another
 * field, which would need a composite index - the same convention the leave
 * routes follow.
 */
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...REQUESTER_ROLES);
    const db = getAdminDb();
    const col = db.collection("colleges").doc(session.collegeId).collection(COL);
    const scope = new URL(request.url).searchParams.get("scope") ?? "mine";

    let rows: (PermissionRequest & { id: string })[] = [];

    if (scope === "approvals") {
      const snap = await col.where("status", "in", PENDING_PERMISSION_STATUSES).get();
      rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PermissionRequest & { id: string });
      // Never your own - approving your own permission is exactly what the
      // routing exists to prevent.
      rows = rows.filter((r) => r.uid !== session.uid);
      if (session.role === "HOD") {
        // An HOD decides the department they are working in (the "Working as" pick - an HOD of several departments, or of a
        // department and its sub-department, sees one at a time), and only the ones actually routed to the HOD tier.
        const depts = await resolveHodDepartments(db, session.collegeId, session.uid);
        rows = rows.filter((r) => r.status === "PENDING_HOD" && !!r.department && depts.includes(r.department));
      } else if (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") {
        // What is routed to them; the Principal also sees the Vice Principal's (senior override).
        const role = session.role;
        rows = rows.filter((r) => canDecideStage(role, waitingStages(r)));
      } else {
        rows = [];
      }
      // Which Leave Approvals tab each requester belongs to (the queue shows a request only under its own tab).
      const cats = await categoriesByUid(db, session.collegeId, rows.map((r) => r.uid));
      rows = await attachRequesterContact(db, session.collegeId, rows.map((r) => ({ ...r, category: cats.get(r.uid) ?? "vacation" })));
    } else {
      // `?uid=` lets an approver browsing someone else's leave profile (see
      // LeaveCalendar's own uid prop) see that person's permission count too
      // - same access rule every other "view someone's leave profile" read
      // uses. Defaults to the caller's own.
      const targetUid = new URL(request.url).searchParams.get("uid") || session.uid;
      if (targetUid !== session.uid && !(await canAccessLeaveProfile(db, session.collegeId, session.role, session.uid, targetUid))) {
        return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
      }
      const snap = await col.where("uid", "==", targetUid).get();
      rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PermissionRequest & { id: string });
    }

    rows.sort((a, b) => {
      const ad = `${a.date}T${a.fromTime}`;
      const bd = `${b.date}T${b.fromTime}`;
      return bd.localeCompare(ad);
    });

    return NextResponse.json({ permissions: rows });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/permissions GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...REQUESTER_ROLES);
    const body = (await readJsonBody(request)) as Partial<{
      date: string; fromTime: string; toTime: string; reason: string;
    }>;

    const date = (body.date ?? "").trim();
    const fromTime = (body.fromTime ?? "").trim();
    const toTime = (body.toTime ?? "").trim();
    const reason = (body.reason ?? "").trim();

    if (!DATE.test(date)) return NextResponse.json({ error: "A valid date is required" }, { status: 400 });
    if (!TIME.test(fromTime) || !TIME.test(toTime)) {
      return NextResponse.json({ error: "From and To time are required (24-hour HH:MM)" }, { status: 400 });
    }
    if (minutesOf(toTime) <= minutesOf(fromTime)) {
      return NextResponse.json({ error: "To time must be after From time" }, { status: 400 });
    }
    if (!reason) return NextResponse.json({ error: "Enter a reason." }, { status: 400 });

    const db = getAdminDb();
    if (await isOfficeManaged(db, session.collegeId, session)) {
      return NextResponse.json({ error: OFFICE_MANAGED_MESSAGE }, { status: 403 });
    }
    const identity = await resolveEmployeeIdentity(db, session.collegeId, session.uid);
    if (!identity) {
      return NextResponse.json({ error: "No employee record found for your account" }, { status: 400 });
    }

    // The college's own routing decides the tier, exactly as it does for
    // leave - so a faculty member reaches their HOD and an HOD reaches the
    // Principal, and a college that has re-pointed either one is honoured
    // here too rather than being second-guessed.
    const settings = await loadCollegeSettings(db, session.collegeId);
    const { role } = await ownRequestRoles(db, session.collegeId, session.uid, session.roles ?? [], session.role);
    const office = await resolveOfficeRoute(db, session.collegeId, session.uid);
    const stages = office ? ["HOD" as const] : await unitStagesForStaff(db, session.collegeId, session.uid, settings.leaveApprovalRouting, role,
      resolveApproverStages(settings.leaveApprovalRouting, role, await departmentHasHod(db, session.collegeId, identity.department)));
    const stage = stages[0];
    const status: PermissionRequestStatus = approverStageToStatus(stage);
    // A Functional Unit member: the HOD tier is their unit head's (lib/functionalUnits/leaveRoute.ts); the HOD only views it.
    const unitRoute = office ?? (stages.includes("HOD") ? await resolveUnitRoute(db, session.collegeId, session.uid) : null);
    const scope = stage === "HOD" ? identity.department ?? "" : "*";
    const pendingKey = `${stage}|${scope}`;

    // A Registrar / Vice Chancellor / Pro Vice Chancellor's own permission is approved on submission.
    const postTitle = await leadershipPostOf(db, session.collegeId, session.uid);

    const now = new Date();
    const doc = {
      collegeId: session.collegeId,
      uid: session.uid,
      employeeName: identity.name,
      department: identity.department ?? "",
      role,
      date,
      fromTime,
      toTime,
      minutes: minutesOf(toTime) - minutesOf(fromTime),
      reason,
      status,
      approverStage: stage,
      ...(stages.length > 1 ? { approverStages: stages } : {}),
      chain: [stage],
      stageIndex: 0,
      pendingKey,
      ...(postTitle
        ? { status: "APPROVED" as const, pendingKey: null, decidedByUid: session.uid, decidedByName: `${postTitle} (approved on submission)`, decidedAt: now }
        : {}),
      ...(unitRoute ? { unitRoute } : {}),
      createdAt: now,
      updatedAt: now,
    };

    // Sending the same day and times again returns the request already there (no second record, no second notice).
    const saved = await createPermissionOnce(db, session.collegeId, doc);
    if (!saved.created) return NextResponse.json({ id: saved.id, status: saved.status, alreadyExists: true });

    if (postTitle) await excuseLateCheckInByPermission(db, session.collegeId, session.uid, date).catch((e) => console.error("[leave/permissions POST] late excuse failed:", e));

    try {
      if (!postTitle) await notifyPermissionRequested(db, session.collegeId, { id: saved.id, ...doc });
    } catch (notifyErr) {
      // The request itself is saved; a failed notification must not lose it.
      console.error("[leave/permissions POST] notify failed:", notifyErr);
    }

    return NextResponse.json({ id: saved.id, status: saved.status }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/permissions POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
