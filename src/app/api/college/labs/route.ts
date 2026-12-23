export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadDepartmentIndex } from "@/lib/departments/stampIds";
import { resolveDepartmentId } from "@/lib/departments/resolve";
import { LAB_READ_ROLES, LAB_WRITE_ROLES, guardErrorResponse, serverErrorResponse, writableDepartments } from "@/lib/labs/labAccess";
import { listLabs, loadRoles } from "@/lib/labs/labStore";
import { createLab } from "@/lib/labs/labService";
import { createLabSchema } from "@/lib/labs/schemas";

// Labs of the college. GET is open to every college role (a lab's weekly slots are useful to students and faculty
// too); POST is the HOD's (own departments) and the Principal / VP's (any). Design notes: .claude/rules/labs.md

/**
 * GET /api/college/labs?department=X&includeInactive=1
 *   - no `department`: every active lab in the college
 *   - `department`: labs that department may use (owned + shared with it), plus that department's lab roles
 */
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...LAB_READ_ROLES);
    const db = getAdminDb();
    const params = new URL(request.url).searchParams;
    const department = params.get("department")?.trim() ?? "";
    const canWrite = (LAB_WRITE_ROLES as readonly string[]).includes(session.role);
    // Inactive labs are only for the people who manage them (to re-activate); everyone else sees live labs.
    const includeInactive = canWrite && params.get("includeInactive") === "1";

    let departmentId: string | null = null;
    let resolvedName = "";
    if (department) {
      const resolved = resolveDepartmentId(await loadDepartmentIndex(db, session.collegeId), department);
      if (!resolved.ok) return NextResponse.json({ error: `Department "${department}" not found. Select a department from the list.` }, { status: 400 });
      departmentId = resolved.id;
      resolvedName = resolved.name;
    }

    const [labs, roles, grant] = await Promise.all([
      listLabs(db, session.collegeId, { departments: resolvedName ? [resolvedName] : undefined, includeInactive }),
      resolvedName ? loadRoles(db, session.collegeId, departmentId) : Promise.resolve(null),
      canWrite ? writableDepartments(db, session) : Promise.resolve(null),
    ]);
    return NextResponse.json({
      labs,
      ...(roles ? { roles: roles.roles, rolesAreDefault: roles.isDefault } : {}),
      // The screen uses these only to show or hide controls; every write is checked again on the server.
      canManage: !!grant,
      manageableDepartments: grant ? (grant.all ? "ALL" : grant.departments) : [],
    });
  } catch (err) {
    const guard = guardErrorResponse(err);
    if (guard) return guard;
    console.error("[college/labs GET]", err);
    return serverErrorResponse();
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...LAB_WRITE_ROLES);
    const parsed = createLabSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) return NextResponse.json({ error: "Enter the lab name and select its department." }, { status: 400 });

    const db = getAdminDb();
    const result = await createLab(db, { collegeId: session.collegeId, uid: session.uid, grant: await writableDepartments(db, session) }, parsed.data);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ lab: result.value }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    const guard = guardErrorResponse(err);
    if (guard) return guard;
    console.error("[college/labs POST]", err);
    return serverErrorResponse();
  }
}
