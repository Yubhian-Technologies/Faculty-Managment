export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApprovalError } from "@/lib/approvals";
import { actingUser, authenticate, failure, readJson } from "@/lib/http/collegeRoute";
import { ANY_PERMISSION_ROLE } from "@/lib/studentPermissions/http";
import { mayManage } from "@/lib/studentPermissions/edit";
import { isRequestAction } from "@/lib/studentPermissions/lifecycle";
import { COLLEGE_VIEW_ROLES, viewsCollege } from "@/lib/studentPermissions/roles";
import { addDocuments, assertActionAllowed, cancelRequest, decide, editRequest, getRequest, listPermissionAudit, resubmitRequest, retryEffects, returnForCorrection, reviewProof, revokeRequest, submitProof } from "@/lib/studentPermissions/service";

type Ctx = { params: Promise<{ id: string }> };

// One request, visible only to people involved with it (requester, covered student,
// the department's HOD, Vice Principal / Principal, the class incharge).
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const session = await authenticate(...ANY_PERMISSION_ROLE, ...COLLEGE_VIEW_ROLES);
    const db = getAdminDb();
    const { id } = await params;
    const user = await actingUser(db, session);
    const request = await getRequest(db, user, id);
    // ?audit=1 adds the request's change trail (who changed what, with before / after), one page of it.
    const url = new URL(_request.url);
    // The trail is for the people who manage requests (HOD, Vice Principal, Principal) and the College Office - not for the student, mentor or incharge.
    if (url.searchParams.get("audit") === "1") {
      if (!(await mayManage(db, user, request)) && !viewsCollege(user.roles)) return NextResponse.json({ request, audit: [], auditNextBefore: null });
      const trail = await listPermissionAudit(db, user.collegeId, id, { limit: Number(url.searchParams.get("limit")) || 50, before: url.searchParams.get("before") ?? undefined });
      return NextResponse.json({ request, audit: trail.items, auditNextBefore: trail.nextBefore });
    }
    return NextResponse.json({ request });
  } catch (err) {
    return failure(err, "college/student-permissions/[id] GET");
  }
}

// Act on a request: APPROVE / REJECT (the current stage's approver), CANCEL (the
// requester, while pending), REVOKE (whoever decided the final stage, after approval),
// RETRY (re-run a failed attendance update). Who may do what is decided by the
// approvals engine and the permission kind, not by this route.
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const session = await authenticate(...ANY_PERMISSION_ROLE);
    const db = getAdminDb();
    const { id } = await params;
    const body = (await readJson(request)) as { action?: string; remark?: string; proofLater?: boolean; files?: { url: string; name: string }[]; pastAttendance?: string; changes?: unknown; version?: number };
    const user = await actingUser(db, session);
    const remark = typeof body.remark === "string" ? body.remark.slice(0, 500) : undefined;
    const proofLater = typeof body.proofLater === "boolean" ? body.proofLater : undefined;
    // The version the approver had on screen; a decision on a request that has since changed is refused.
    const expectedVersion = typeof body.version === "number" ? body.version : undefined;
    const seen = expectedVersion === undefined ? {} : { expectedVersion };
    const versionArg: [number?] = expectedVersion === undefined ? [] : [expectedVersion];

    if (isRequestAction(body.action)) await assertActionAllowed(db, user, id, body.action);

    switch (body.action) {
      case "APPROVE": return NextResponse.json({ request: await decide(db, user, id, "APPROVE", remark, ...(expectedVersion === undefined && proofLater === undefined ? [] : [{ ...seen, ...(proofLater === undefined ? {} : { proofLater }) }])) });
      case "REJECT": return NextResponse.json({ request: await decide(db, user, id, "REJECT", remark, ...(expectedVersion === undefined ? [] : [seen])) });
      case "CANCEL": return NextResponse.json({ request: await cancelRequest(db, user, id, remark, body.pastAttendance === "KEEP" || body.pastAttendance === "REMOVE" ? body.pastAttendance : undefined) });
      case "REVOKE": return NextResponse.json({ request: await revokeRequest(db, user, id, remark ?? "", body.pastAttendance === "KEEP" || body.pastAttendance === "REMOVE" ? body.pastAttendance : undefined) });
      // HOD: change details / send back / add documents for the student. Requester: correct and resubmit.
      case "EDIT": return NextResponse.json({ request: await editRequest(db, user, id, { ...(body.changes as object), ...(remark ? { remark } : {}) }) });
      case "RETURN_FOR_CORRECTION": return NextResponse.json({ request: await returnForCorrection(db, user, id, remark) });
      case "RESUBMIT": return NextResponse.json({ request: await resubmitRequest(db, user, id, { ...(body.changes as object), ...(remark ? { remark } : {}) }) });
      case "ADD_DOCUMENTS": return NextResponse.json({ request: await addDocuments(db, user, id, body.files) });
      case "RETRY": return NextResponse.json({ request: await retryEffects(db, user, id) });
      case "SUBMIT_PROOF": return NextResponse.json({ request: await submitProof(db, user, id, Array.isArray(body.files) ? body.files : []) });
      case "VERIFY_PROOF": return NextResponse.json({ request: await reviewProof(db, user, id, "VERIFY", remark, ...versionArg) });
      case "RETURN_PROOF": return NextResponse.json({ request: await reviewProof(db, user, id, "RETURN", remark, ...versionArg) });
      case "REJECT_PROOF": return NextResponse.json({ request: await reviewProof(db, user, id, "REJECT", remark, ...versionArg) });
      case "MARK_DOCS_RECEIVED": return NextResponse.json({ request: await reviewProof(db, user, id, "RECEIVED", remark, ...versionArg) });
      default: throw new ApprovalError("INVALID", "Unknown action", 400);
    }
  } catch (err) {
    return failure(err, "college/student-permissions/[id] PATCH");
  }
}
