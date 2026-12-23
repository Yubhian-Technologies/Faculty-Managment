export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { cleanLateDeduction, lateDeductionRef, readLateDeduction } from "@/lib/leave/lateDeductionRule";

// The college's late check-in CL deduction rule. The College Office switches it on / off and sets the numbers;
// Principal / VP read it (their Attendance Timings card states the rule).

function failed(err: unknown, label: string) {
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[college/settings/late-deduction ${label}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

export async function GET() {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");
    const snap = await lateDeductionRef(getAdminDb(), session.collegeId).get();
    return NextResponse.json({ rule: readLateDeduction(snap.data()) });
  } catch (err) {
    return failed(err, "GET");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE");
    const body = await readJsonBody(request);
    let rule;
    try { rule = cleanLateDeduction(body); } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "Check the rule." }, { status: 400 });
    }
    const db = getAdminDb();
    const ref = lateDeductionRef(db, session.collegeId);
    const before = readLateDeduction((await ref.get()).data());
    await ref.set({ ...rule, updatedAt: new Date(), updatedBy: session.uid, updatedByName: session.email ?? "" });
    await writeAuditLogSafe(db, session.collegeId, {
      action: "LATE_DEDUCTION_RULE_CHANGED",
      performedBy: session.uid,
      performedByName: session.email,
      details: { from: before, to: rule },
    });
    return NextResponse.json({ rule });
  } catch (err) {
    return badBodyResponse(err) ?? failed(err, "PUT");
  }
}
