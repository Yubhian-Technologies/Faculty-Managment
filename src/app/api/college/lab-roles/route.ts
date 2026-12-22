export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadDepartmentIndex } from "@/lib/departments/stampIds";
import { resolveDepartmentId } from "@/lib/departments/resolve";
import { LAB_READ_ROLES, LAB_WRITE_ROLES, guardErrorResponse, serverErrorResponse, writableDepartments } from "@/lib/labs/labAccess";
import { loadRoles } from "@/lib/labs/labStore";
import { saveRoles } from "@/lib/labs/labService";
import { saveRolesSchema } from "@/lib/labs/schemas";

// The roles a department uses for its labs. Until an HOD changes them a department has the two defaults (Lab
// In-charge, Lab Programmer); nothing is stored for a department that never customised them.

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...LAB_READ_ROLES);
    const department = new URL(request.url).searchParams.get("department")?.trim() ?? "";
    if (!department) return NextResponse.json({ error: "Select a department." }, { status: 400 });
    const db = getAdminDb();
    const resolved = resolveDepartmentId(await loadDepartmentIndex(db, session.collegeId), department);
    if (!resolved.ok) return NextResponse.json({ error: `Department "${department}" not found. Select a department from the list.` }, { status: 400 });
    const { roles, isDefault } = await loadRoles(db, session.collegeId, resolved.id);
    return NextResponse.json({ roles, isDefault });
  } catch (err) {
    const guard = guardErrorResponse(err);
    if (guard) return guard;
    console.error("[college/lab-roles GET]", err);
    return serverErrorResponse();
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember(...LAB_WRITE_ROLES);
    const parsed = saveRolesSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) return NextResponse.json({ error: "Select a department and enter a name for every role." }, { status: 400 });
    const db = getAdminDb();
    const result = await saveRoles(db, { collegeId: session.collegeId, uid: session.uid, grant: await writableDepartments(db, session) }, parsed.data);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ roles: result.value.roles });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    const guard = guardErrorResponse(err);
    if (guard) return guard;
    console.error("[college/lab-roles PUT]", err);
    return serverErrorResponse();
  }
}
