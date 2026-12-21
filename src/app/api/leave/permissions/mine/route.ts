export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { statusesFor } from "@/lib/leave/permissionView";
import { PENDING_PERMISSION_STATUSES, type PermissionRequest } from "@/types/permission";

const PAGE = 20;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// GET ?view=current|history&status=&from=&to=&cursor= - the caller's own permission requests, newest day first.
// Filtering and paging happen in the query (index permissionRequests uid, status, date).
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "PANEL_MEMBER", "HOD", "VICE_PRINCIPAL", "PRINCIPAL",
      "COLLEGE_OFFICE", "COLLEGE_STAFF", "ACCOUNTS", "FINANCE", "ACADEMICS", "IQAC_COORDINATOR",
      "T_AND_P", "R_AND_D", "LIBRARY", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT",
    );
    const q = new URL(request.url).searchParams;
    const view = q.get("view") === "history" ? "history" : "current";
    const col = getAdminDb().collection("colleges").doc(session.collegeId).collection("permissionRequests");

    let query = col
      .where("uid", "==", session.uid)
      .where("status", "in", statusesFor(view, q.get("status"), PENDING_PERMISSION_STATUSES));
    const from = q.get("from") ?? "";
    const to = q.get("to") ?? "";
    if (DATE.test(from)) query = query.where("date", ">=", from);
    if (DATE.test(to)) query = query.where("date", "<=", to);
    query = query.orderBy("date", "desc");

    const cursor = q.get("cursor");
    if (cursor && !cursor.includes("/")) {
      const after = await col.doc(cursor).get();
      if (after.exists && after.get("uid") === session.uid) query = query.startAfter(after);
    }

    const snap = await query.limit(PAGE + 1).get();
    const docs = snap.docs.slice(0, PAGE);
    const permissions = docs.map((d) => {
      const data = d.data() as PermissionRequest;
      const created = data.createdAt as unknown as { toMillis?: () => number } | undefined;
      return { ...data, id: d.id, createdAtMs: created?.toMillis?.() ?? null };
    });
    return NextResponse.json({ permissions, nextCursor: snap.docs.length > PAGE ? docs[docs.length - 1].id : null });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/permissions/mine GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
