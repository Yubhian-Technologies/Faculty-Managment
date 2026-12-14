export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { notifyAdminsOfOrder, setFoodOrderStatus, theatreCol } from "@/lib/theatre/server";
import type { TheatreFoodOrder } from "@/types/theatre";
import { loadOwnTheatreStudent, theatreError } from "@/lib/theatre/http";

type Ctx = { params: Promise<{ id: string }> };

// A student can cancel an order only while it is still PLACED.
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const { id } = await params;
    const db = getAdminDb();
    const own = await loadOwnTheatreStudent(db, session.collegeId, session.uid);
    if (!own.ok) return own.response;
    await setFoodOrderStatus(db, session.collegeId, id, "CANCELLED", { studentId: own.student.id }, Date.now());
    const after = await theatreCol(db, session.collegeId, "theatreFoodOrders").doc(id).get();
    if (after.exists) await notifyAdminsOfOrder(db, session.collegeId, { ...(after.data() as TheatreFoodOrder), id }, "CANCELLED");
    return NextResponse.json({ ok: true });
  } catch (err) {
    return theatreError(err, "college/student/me/theatre-orders/[id] DELETE");
  }
}
