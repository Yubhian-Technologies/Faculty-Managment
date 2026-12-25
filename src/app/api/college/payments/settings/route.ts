export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { paymentSecretConfigured } from "@/lib/payments/secretBox";
import { buildCcavenueSettings } from "@/lib/payments/settingsInput";
import { paymentProxyConfigured } from "@/lib/payments/proxyPost";
import { loadCcavenue, paymentErrorResponse, paymentRefs, requirePaymentsManager, settingsView } from "@/lib/payments/server";

// A college's CCAvenue account (?collegeId): Accounts (its location) / Super Admin.
// GET never returns the Working Key; PUT { enabled, env, merchantId, accessCode, workingKey? } -
// a blank workingKey keeps the saved one. The key is stored encrypted (PAYMENT_CONFIG_SECRET).

export async function GET(request: Request) {
  try {
    const db = getAdminDb();
    const session = await requirePaymentsManager(db, request);
    return NextResponse.json({ settings: settingsView(await loadCcavenue(db, session.collegeId)), secretConfigured: paymentSecretConfigured(), proxyConfigured: paymentProxyConfigured() });
  } catch (err) {
    return paymentErrorResponse(err, "[college/payments/settings GET]");
  }
}

export async function PUT(request: Request) {
  try {
    const db = getAdminDb();
    const session = await requirePaymentsManager(db, request);
    const body = (await readJsonBody(request)) as { enabled?: unknown; env?: unknown; merchantId?: unknown; accessCode?: unknown; workingKey?: unknown; apiKeys?: unknown };
    const cur = await loadCcavenue(db, session.collegeId);
    const actor = session.email;
    const { next, workingKeyChanged } = buildCcavenueSettings(body, cur, actor);
    const { enabled, env, merchantId, apiKeys = [] } = next;
    await paymentRefs(db, session.collegeId).settings.set(next);
    await writeAuditLogSafe(db, session.collegeId, {
      action: "PAYMENT_SETTINGS_UPDATED", performedBy: session.uid, performedByName: actor, targetId: "ccavenue",
      details: { enabled, env, merchantId, workingKeyChanged, apiKeys: apiKeys.map((k) => k.label) },
    });
    return NextResponse.json({ settings: settingsView(next), secretConfigured: paymentSecretConfigured(), proxyConfigured: paymentProxyConfigured() });
  } catch (err) {
    return paymentErrorResponse(err, "[college/payments/settings PUT]");
  }
}
