export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { ApprovalError } from "@/lib/approvals";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure, readJson } from "@/lib/http/collegeRoute";
import { addCoordinator, departmentFaculty, removeCoordinator } from "@/lib/cells/service";

type Ctx = { params: Promise<{ cellId: string }> };

// The Faculty Head's coordinators.
//   GET ?department=   the department's faculty to choose from
//   POST {facultyId}   names a coordinator
//   DELETE ?facultyId= removes one
export async function GET(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    const { cellId } = await params;
    const department = new URL(request.url).searchParams.get("department")?.trim();
    if (!department) throw new ApprovalError("INVALID", "Choose a department.", 400);
    return NextResponse.json({ faculty: await departmentFaculty(db, await actingUser(db, session), cellId, department) });
  } catch (err) {
    return failure(err, "college/cells/[cellId]/coordinators GET");
  }
}

export async function POST(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    const { cellId } = await params;
    const body = (await readJson(request)) as { facultyId?: string };
    if (!body.facultyId) throw new ApprovalError("INVALID", "Choose a faculty member.", 400);
    return NextResponse.json({ coordinator: await addCoordinator(db, await actingUser(db, session), cellId, body.facultyId) }, { status: 201 });
  } catch (err) {
    return failure(err, "college/cells/[cellId]/coordinators POST");
  }
}

export async function DELETE(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    const { cellId } = await params;
    const facultyId = new URL(request.url).searchParams.get("facultyId");
    if (!facultyId) throw new ApprovalError("INVALID", "Choose a coordinator.", 400);
    await removeCoordinator(db, await actingUser(db, session), cellId, facultyId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err, "college/cells/[cellId]/coordinators DELETE");
  }
}
