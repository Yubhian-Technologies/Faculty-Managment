export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { cleanFacultyOrder } from "@/lib/faculty/facultyOrder";
import { MAX_STAFF_ORDER, staffOrderRef } from "@/lib/supportingStaff/staffOrder";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";

// Arrange Order on the Supporting Staff list. Body: { department, order: staffId[] }; an empty order resets that
// department to the default (most senior first).
export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL");
    const body = (await readJsonBody(request)) as { department?: unknown; order?: unknown } | null;
    const department = typeof body?.department === "string" ? body.department : "";
    if (!department) return NextResponse.json({ error: "Select a department." }, { status: 400 });

    const db = getAdminDb();
    const members = await db.collection("colleges").doc(session.collegeId).collection("supportingStaff")
      .where("department", "==", department).select().get();
    const order = cleanFacultyOrder(body?.order, new Set(members.docs.map((d) => d.id)));
    if (!order || order.length > MAX_STAFF_ORDER) {
      return NextResponse.json({ error: "Unable to save the order. Reload the list and try again." }, { status: 400 });
    }

    const ref = staffOrderRef(db, session.collegeId);
    await db.runTransaction(async (tx) => {
      const departments = { ...((await tx.get(ref)).data()?.departments as Record<string, string[]> | undefined) };
      if (order.length) departments[department] = order;
      else delete departments[department];
      tx.set(ref, { departments, updatedAt: new Date(), updatedByUid: session.uid });
    });

    await writeAuditLogSafe(db, session.collegeId, {
      action: "SUPPORTING_STAFF_ORDER_CHANGED",
      performedBy: session.uid,
      targetId: department,
      details: { department, count: order.length, reset: order.length === 0, byRole: session.role },
    });
    return NextResponse.json({ ok: true, count: order.length });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/supporting-staff-order PUT]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
