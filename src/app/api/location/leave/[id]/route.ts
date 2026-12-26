export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { Timestamp } from "firebase-admin/firestore";
import type { LeaveRequest } from "@/types/locationStaff";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireRole(
      "LOCATION_DEPT_HEAD",
      "LOCATION_STAFF_ADMIN",
      "ADMINISTRATION",
      "SUPER_ADMIN"
    );

    const { id } = await params;
    const body = (await readJsonBody(request)) as { status?: LeaveRequest["status"]; approvedByUid?: string; reason?: string };

    if (!body.status || !["APPROVED", "REJECTED"].includes(body.status)) {
      return NextResponse.json({ error: "Valid status (APPROVED/REJECTED) required" }, { status: 400 });
    }

    const { searchParams } = new URL(request.url);
    const locationId = searchParams.get("locationId") || session.locationId;
    if (!locationId) {
      return NextResponse.json({ error: "Select a location." }, { status: 400 });
    }
    if (session.role !== "SUPER_ADMIN" && session.locationId !== locationId) {
      return NextResponse.json({ error: "You do not have access to this location." }, { status: 403 });
    }

    const db = getAdminDb();
    const location = db.collection("locations").doc(locationId);
    const leaveRef = location.collection("leaveRequests").doc(id);

    const updates: Record<string, unknown> = {
      status: body.status,
      approvedByUid: session.uid,
      updatedAt: Timestamp.now(),
    };
    if (body.reason) updates.reason = body.reason;

    // One transaction: only a PENDING request is decided, and the balance moves with the decision - a retry, a second
    // tab or a second approver finds it decided and takes nothing more.
    const refused = await db.runTransaction(async (tx) => {
      const leaveSnap = await tx.get(leaveRef);
      if (!leaveSnap.exists) return { error: "Leave request not found. It may have been deleted.", status: 404 };
      const leaveData = leaveSnap.data() as LeaveRequest;
      if (leaveData.status !== "PENDING") {
        return { error: `Unable to update the leave request. It has already been ${leaveData.status.toLowerCase()}.`, status: 409 };
      }
      const staffRef = location.collection("staff").doc(leaveData.staffId);
      const staffSnap = body.status === "APPROVED" ? await tx.get(staffRef) : null;
      tx.set(leaveRef, updates, { merge: true });
      if (staffSnap?.exists) {
        const { leaveBalance = 0, leaveTaken = 0 } = staffSnap.data() as { leaveBalance?: number; leaveTaken?: number };
        if (leaveBalance > 0) {
          tx.set(staffRef, { leaveBalance: leaveBalance - 1, leaveTaken: leaveTaken + 1, updatedAt: Timestamp.now() }, { merge: true });
        }
      }
      return null;
    });
    if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[location/leave/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
