export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApprovalError } from "@/lib/approvals";
import { actingUser, authenticate, failure, pageOptions, readJson } from "@/lib/http/collegeRoute";
import { ANY_PERMISSION_ROLE, OVERSIGHT_ROLES, STUDENT_ROLE } from "@/lib/studentPermissions/http";
import { withClassLabels } from "@/lib/studentPermissions/classLabels";
import { COLLEGE_VIEW_ROLES, hodOnlyRoles } from "@/lib/studentPermissions/roles";
import { createFacultyRequests, createStudentRequest, FACULTY_RAISER_ROLES, listForOversightPage, listInboxPage, listMinePage, type PermissionRequest } from "@/lib/studentPermissions/service";

// Student permission requests.
//   GET  ?view=mine      requests I raised (a student also sees those raised for them)
//   GET  ?view=inbox     requests waiting for MY decision
//   GET  ?view=oversight everything in the departments I oversee (HOD / Vice Principal / Principal)
//   POST                 raise one: a student for themselves, or faculty for a group of students

export async function GET(request: Request) {
  try {
    // + the College Office: reads the whole college's requests (oversight), never raises or decides one.
    const session = await authenticate(...ANY_PERMISSION_ROLE, ...COLLEGE_VIEW_ROLES);
    const db = getAdminDb();
    const url = new URL(request.url);
    // The HOD pages ask `workAs=HOD`: a login that is also Vice Principal / Principal sees only its departments there.
    const acting = await actingUser(db, session);
    const user = url.searchParams.get("workAs") === "HOD" ? { ...acting, roles: hodOnlyRoles(acting.roles), hodActiveOnly: true } : acting;
    const view = url.searchParams.get("view") ?? "mine";
    const opts = pageOptions(url);
    const pageResponse = async (page: { items: PermissionRequest[]; nextBefore: string | null }) =>
      NextResponse.json({ requests: await withClassLabels(db, session.collegeId, page.items), nextBefore: page.nextBefore });

    if (view === "mine") return pageResponse(await listMinePage(db, user, opts));
    if (view === "inbox") {
      if (user.roles.includes(STUDENT_ROLE) && user.roles.length === 1) return NextResponse.json({ requests: [] });
      return pageResponse(await listInboxPage(db, user, opts));
    }
    if (view === "oversight") {
      if (!OVERSIGHT_ROLES.some((r) => user.roles.includes(r))) throw new ApprovalError("FORBIDDEN", "Unable to view these permissions. You do not have access to them.", 403);
      return pageResponse(await listForOversightPage(db, user, opts));
    }
    throw new ApprovalError("INVALID", "Unknown view", 400);
  } catch (err) {
    return failure(err, "college/student-permissions GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await authenticate(...ANY_PERMISSION_ROLE);
    const db = getAdminDb();
    const user = await actingUser(db, session);
    const body = await readJson(request);

    // A student raises for themselves; anyone else raises for the students they pick.
    if (session.role === STUDENT_ROLE) {
      return NextResponse.json({ requests: [await createStudentRequest(db, user, body)] }, { status: 201 });
    }
    if (!FACULTY_RAISER_ROLES.some((r) => user.roles.includes(r))) throw new ApprovalError("FORBIDDEN", "Unable to raise a request for students. You do not have access to it.", 403);
    return NextResponse.json({ requests: await createFacultyRequests(db, user, body) }, { status: 201 });
  } catch (err) {
    return failure(err, "college/student-permissions POST");
  }
}
