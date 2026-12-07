export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { paymentErrorResponse } from "@/lib/payments/server";
import { requireScholarshipManager } from "@/lib/fees/http";
import { FeeError, feeRefs, govtReleasesFor, reverseGovtRelease } from "@/lib/fees/server";
import { releaseState } from "@/lib/fees/rules";
import type { StudentFeeAccount } from "@/types/fees";

// Scholarship Cell > a student's fee reimbursement (lib/fees/rules.ts releaseState).
// GET ?accountId=   the account's status + every government release recorded for it (newest first, reversed ones kept)
// POST { creditId, accountId, reason }   reverses one release entered by mistake (kept, marked reversed; the
//   student's "government received" goes down by it). Audit FEE_GOVT_RELEASE_REVERSED.

async function loadAccount(db: FirebaseFirestore.Firestore, collegeId: string, accountId: string) {
  if (!accountId) throw new FeeError("Select a student.");
  const snap = await feeRefs(db, collegeId).accounts.doc(accountId).get();
  if (!snap.exists) throw new FeeError("Fee account not found. It may have been deleted.", 404);
  return snap.data() as StudentFeeAccount;
}

export async function GET(request: Request) {
  try {
    const db = getAdminDb();
    const session = await requireScholarshipManager(db, request);
    const a = await loadAccount(db, session.collegeId, new URL(request.url).searchParams.get("accountId") ?? "");
    const releases = await govtReleasesFor(db, session.collegeId, a);
    return NextResponse.json({
      account: { id: a.id, rollNumber: a.rollNumber, name: a.name, academicYear: a.academicYear, govtShare: a.govtShare, govtReceived: a.govtReceived ?? 0 },
      release: releaseState(a), releases,
    });
  } catch (err) {
    return paymentErrorResponse(err, "[college/fees/scholarship/releases GET]");
  }
}

export async function POST(request: Request) {
  try {
    const db = getAdminDb();
    const session = await requireScholarshipManager(db, request);
    const body = (await readJsonBody(request)) as { creditId?: unknown; accountId?: unknown; reason?: unknown };
    const creditId = String(body.creditId ?? "").trim();
    const accountId = String(body.accountId ?? "").trim();
    const reason = String(body.reason ?? "").trim().slice(0, 300);
    if (!creditId || !accountId) throw new FeeError("Select the release to reverse.");
    if (!reason) throw new FeeError("Enter the reason for reversing it.");
    const out = await reverseGovtRelease(db, session.collegeId, { creditId, accountId, reason, byName: session.byName });
    await writeAuditLogSafe(db, session.collegeId, {
      action: "FEE_GOVT_RELEASE_REVERSED", performedBy: session.uid, performedByName: session.byName, targetId: accountId,
      details: { creditId, rollNumber: out.rollNumber, name: out.name, amount: out.amount, reason, receivedAfter: out.govtReceived },
    });
    return NextResponse.json({ ok: true, ...out });
  } catch (err) {
    return paymentErrorResponse(err, "[college/fees/scholarship/releases POST]");
  }
}
