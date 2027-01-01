export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getISTParts } from "@/lib/attendance/istTime";
import { REQUESTS_COL, BALANCES_COL, balanceDocId } from "@/lib/leave/balanceEngine";

const PAGE = 20;

// GET ?cursor= - the caller's own automatic Casual Leave deductions for late check-ins (the college's rule, lib/leave/lateDeductionRule.ts).
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "PANEL_MEMBER", "HOD", "VICE_PRINCIPAL", "PRINCIPAL",
      "COLLEGE_OFFICE", "COLLEGE_STAFF", "ACCOUNTS", "FINANCE", "ACADEMICS", "IQAC_COORDINATOR",
      "T_AND_P", "R_AND_D", "LIBRARY", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT",
    );
    const db = getAdminDb();
    const col = REQUESTS_COL(session.collegeId, db);
    const mine = col.where("uid", "==", session.uid).where("isLateAttendancePenalty", "==", true);
    const cursor = new URL(request.url).searchParams.get("cursor");

    let query = mine.orderBy("fromDate", "desc");
    if (cursor && !cursor.includes("/")) {
      const after = await col.doc(cursor).get();
      if (after.exists && after.get("uid") === session.uid) query = query.startAfter(after);
    }
    const year = getISTParts().year;
    const [snap, total, balance] = await Promise.all([
      query.limit(PAGE + 1).get(),
      mine.count().get(),
      BALANCES_COL(session.collegeId, db).doc(balanceDocId(session.uid, "CL", year)).get(),
    ]);
    const docs = snap.docs.slice(0, PAGE);
    return NextResponse.json({
      deductions: docs.map((d) => ({
        id: d.id,
        dateMs: (d.get("fromDate") as { toMillis?: () => number } | undefined)?.toMillis?.() ?? null,
        days: (d.get("totalDays") as number) ?? 0,
        reason: (d.get("reason") as string) ?? "",
      })),
      nextCursor: snap.docs.length > PAGE ? docs[docs.length - 1].id : null,
      count: total.data().count,
      clUsedThisYear: (balance.get("used") as number | undefined) ?? 0,
    });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/permissions/cl-deductions GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
