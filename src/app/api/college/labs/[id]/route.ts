export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { LAB_WRITE_ROLES, guardErrorResponse, serverErrorResponse, writableDepartments } from "@/lib/labs/labAccess";
import { deleteLab, updateLab } from "@/lib/labs/labService";
import { updateLabSchema } from "@/lib/labs/schemas";

type Ctx = { params: Promise<{ id: string }> };

// Change or remove one lab. The owner department is fixed once a lab exists; its name, room code, sharing, staff
// and active flag can change. Renaming also refreshes the name printed on the lab's timetable slots.
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember(...LAB_WRITE_ROLES);
    const { id } = await params;
    const parsed = updateLabSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) return NextResponse.json({ error: "Check the lab details and try again." }, { status: 400 });

    const db = getAdminDb();
    const result = await updateLab(db, { collegeId: session.collegeId, uid: session.uid, grant: await writableDepartments(db, session) }, id, parsed.data);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ lab: result.value });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    const guard = guardErrorResponse(err);
    if (guard) return guard;
    console.error("[college/labs/[id] PATCH]", err);
    return serverErrorResponse();
  }
}

// A lab that no timetable slot uses can be deleted; one that is in use is deactivated instead (PATCH isActive).
export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember(...LAB_WRITE_ROLES);
    const { id } = await params;
    const db = getAdminDb();
    const result = await deleteLab(db, { collegeId: session.collegeId, uid: session.uid, grant: await writableDepartments(db, session) }, id);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const guard = guardErrorResponse(err);
    if (guard) return guard;
    console.error("[college/labs/[id] DELETE]", err);
    return serverErrorResponse();
  }
}
