export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { PaymentError, paymentErrorResponse, paymentRefs, settingsView, loadCcavenue } from "@/lib/payments/server";
import { buildCcavenueSettings } from "@/lib/payments/settingsInput";
import { paymentSecretConfigured } from "@/lib/payments/secretBox";
import { paymentProxyConfigured } from "@/lib/payments/proxyPost";
import { examFeeSettingsRef } from "@/lib/examFees/refs";
import { forgetExamFeeEnabled } from "@/lib/examFees/enabled";

// Super Admin: switch exam fees on for a college and set the CCAvenue account they are paid into.
type Params = { params: Promise<{ collegeId: string }> };

async function load(params: Params["params"]) {
  const session = await requireSuperAdmin();
  const { collegeId } = await params;
  const db = getAdminDb();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(collegeId) || !(await db.collection("colleges").doc(collegeId).get()).exists) {
    throw new PaymentError("College not found. It may have been deleted.", 404);
  }
  return { session, collegeId, db };
}

const view = (enabled: boolean, settings: Parameters<typeof settingsView>[0]) => NextResponse.json({
  enabled, settings: settingsView(settings), secretConfigured: paymentSecretConfigured(), proxyConfigured: paymentProxyConfigured(),
});

export async function GET(_request: Request, { params }: Params) {
  try {
    const { db, collegeId } = await load(params);
    const [flag, settings] = await Promise.all([examFeeSettingsRef(db, collegeId).get(), loadCcavenue(db, collegeId, "EXAM")]);
    return view(flag.data()?.enabled === true, settings);
  } catch (err) {
    return paymentErrorResponse(err, "[admin/settings/exam-fee GET]");
  }
}

// PUT { enabled (the module for this college), payOnline (students can pay online; default on once the account is
// complete), env, merchantId, accessCode, workingKey?, apiKeys? } - a blank workingKey keeps the saved one.
export async function PUT(request: Request, { params }: Params) {
  try {
    const { db, collegeId, session } = await load(params);
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const enabled = body.enabled === true;
    const actor = ((await db.collection("systemUsers").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const cur = await loadCcavenue(db, collegeId, "EXAM");
    // The account itself counts as on whenever it is complete: payments already made can still be checked and
    // refunded after the module is switched off.
    const complete = !!String(body.merchantId ?? "").trim() && !!String(body.accessCode ?? "").trim() && (!!String(body.workingKey ?? "").trim() || !!cur?.workingKeyEnc);
    if (enabled && !complete) throw new PaymentError("Enter the Merchant ID, Access Code and Working Key before switching exam fees on");
    const payOnline = body.payOnline !== false;
    const { next, workingKeyChanged } = buildCcavenueSettings({ ...body, enabled: complete && payOnline }, cur, actor);
    const batch = db.batch();
    batch.set(paymentRefs(db, collegeId).examSettings, next);
    batch.set(examFeeSettingsRef(db, collegeId), { enabled, updatedAt: next.updatedAt, updatedByName: actor });
    await batch.commit();
    forgetExamFeeEnabled(collegeId);
    await writeAuditLogSafe(db, collegeId, {
      action: "EXAM_FEE_SETTINGS_CHANGED", performedBy: session.uid, performedByName: actor, targetId: collegeId,
      details: { enabled, payOnline: next.enabled, env: next.env, merchantId: next.merchantId, workingKeyChanged, apiKeys: next.apiKeys?.length ?? 0 },
    });
    return view(enabled, next);
  } catch (err) {
    return paymentErrorResponse(err, "[admin/settings/exam-fee PUT]");
  }
}
