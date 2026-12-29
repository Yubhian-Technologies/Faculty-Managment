export const dynamic = "force-dynamic";

import { hidePanelPrompts } from "@/lib/notifications/visibility";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";

// Every role that can be the recipient of something (e.g. College Staff / Dean
// can be named as a leave-adjustment substitute, R&D gets verification
// requests). Each caller still only ever reads notifications addressed to
// their own uid, so widening this list can't expose anyone else's.
const NOTIFICATION_ROLES = [
  "PRINCIPAL", "VICE_PRINCIPAL", "HOD", "COLLEGE_OFFICE",
  "PANEL_MEMBER", "ACCOUNTS", "FINANCE", "PURCHASE_DEPT", "MANAGEMENT", "SUPER_ADMIN",
  "COLLEGE_STAFF", "DEAN", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
  "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "COLLEGE_ACCOUNTS",
  // Students: exam fee released, permission / gate pass decisions, forum registration ... are written to them by
  // notify() - without these the bell gave a student an empty list and a count of 0.
  "STUDENT", "CLASS_LEADER",
];

export async function GET(request: Request) {
  try {
    // requireCollegeContext (not requireCollegeMember) so GLOBAL roles like
    // FINANCE/PURCHASE_DEPT/MANAGEMENT - whose collegeId comes from a query
    // param, not the session - can fetch their own notifications too.
    const session = await requireCollegeContext(request, ...NOTIFICATION_ROLES);

    const db = getAdminDb();
    // ?count=1 - the bell's unread count only: one count query (1 read per 1,000 unread), no documents. The list
    // below is fetched only when the bell is opened (hooks/useNotifications.ts).
    if (new URL(request.url).searchParams.get("count") === "1") {
      const agg = await db.collection("colleges").doc(session.collegeId).collection("notifications")
        .where("toUid", "==", session.uid).where("read", "==", false).count().get();
      return NextResponse.json({ unread: agg.data().count });
    }
    const snap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("notifications")
      .where("toUid", "==", session.uid)
      .orderBy("createdAt", "desc")
      .limit(30)
      .get();

    // Hides panel-stage prompts already stored for leadership roles (see lib/notifications/visibility.ts).
    const notifications = hidePanelPrompts(session.role, snap.docs.map((d) => ({ id: d.id, ...d.data() }) as { id: string; type?: string; title?: string }));
    return NextResponse.json({ notifications });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ notifications: [] });
    }
    console.error("[notifications GET]", err);
    return NextResponse.json({ notifications: [] });
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireCollegeContext(request, ...NOTIFICATION_ROLES);
    const body = (await readJsonBody(request)) as { id?: string; markAll?: boolean };

    const db = getAdminDb();
    const col = db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("notifications");

    if (body.markAll) {
      const snap = await col
        .where("toUid", "==", session.uid)
        .where("read", "==", false)
        .get();
      const batch = db.batch();
      snap.docs.forEach((d) => batch.update(d.ref, { read: true }));
      await batch.commit();
    } else if (body.id) {
      const ref = col.doc(body.id);
      const doc = await ref.get();
      if (!doc.exists || (doc.data() as { toUid?: string }).toUid !== session.uid) {
        return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
      }
      await ref.update({ read: true });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[notifications PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
