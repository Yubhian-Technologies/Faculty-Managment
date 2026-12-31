export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { paymentProxyConfigured } from "@/lib/payments/proxyPost";
import { gatewayOf, PaymentError, paymentOf } from "@/lib/payments/server";
import { checkPaymentStatus } from "@/lib/payments/statusCheck";
import { accountKey, SWEEP_MAX_PER_RUN, sweepOrder, type SweepCandidate } from "@/lib/payments/sweep";

// Every 15 minutes (functions/src/index.ts paymentStatusSweep, Bearer CRON_SECRET): asks CCAvenue
// about payments left INITIATED for 3 minutes to 7 days (the student closed the browser before
// coming back) and records the answer. Needs the static-IP proxy; without it, does nothing.
// Which payments and in what order: lib/payments/sweep.ts (never-asked first, then the one asked longest ago; an account
// CCAvenue refuses is skipped for the rest of the run, so it cannot hold up the others).

function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (auth.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= auth.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  if (!paymentProxyConfigured()) return NextResponse.json({ skipped: "PAYMENT_PROXY_URL not set" });
  try {
    const db = getAdminDb();
    const now = Date.now();
    // Each college's two accounts (fees + exam; a handful of colleges - no collection-group index needed).
    const colleges = await db.collection("colleges").select().get();
    const accounts = colleges.docs.flatMap((c) => (["FEES", "EXAM"] as const).map((gateway) => ({
      collegeId: c.id, gateway, ref: c.ref.collection("paymentSettings").doc(gateway === "EXAM" ? "examCcavenue" : "ccavenue"),
    })));
    const settings = accounts.length ? await db.getAll(...accounts.map((a) => a.ref)) : [];
    const enabled = new Set<string>();
    settings.forEach((s, i) => {
      if (s.exists && (s.data() as { enabled?: boolean }).enabled === true) enabled.add(accountKey(accounts[i]));
    });
    const all: SweepCandidate[] = [];
    for (const collegeId of new Set([...enabled].map((k) => k.split("|")[0]))) {
      const open = await db.collection("colleges").doc(collegeId).collection("payments").where("status", "==", "INITIATED").get();
      for (const d of open.docs) {
        const p = paymentOf(d.id, d.data());
        const c: SweepCandidate = { collegeId, id: p.id, gateway: gatewayOf(p.purpose), createdAt: p.createdAt, lastCheckedAt: p.lastCheckedAt };
        if (enabled.has(accountKey(c))) all.push(c);
      }
    }

    let checked = 0, changed = 0, failed = 0, skipped = 0;
    const refused = new Set<string>();
    let unreachable = false;
    for (const p of sweepOrder(all, now)) {
      if (checked >= SWEEP_MAX_PER_RUN) break;
      if (refused.has(accountKey(p))) { skipped++; continue; }
      checked++;
      try { if ((await checkPaymentStatus(db, p.collegeId, p.id, { uid: "system", name: "Payment status sweep" })).changed) changed++; }
      catch (e) {
        failed++;
        console.warn("[cron/payment-status]", p.collegeId, p.gateway, p.id, e instanceof Error ? e.message : e);
        if (e instanceof PaymentError && e.code === "API_REFUSED") refused.add(accountKey(p));
        // CCAvenue or the proxy is down: every other call would fail the same way - try again next run.
        if (e instanceof PaymentError && e.code === "UNREACHABLE") { unreachable = true; break; }
      }
    }
    return NextResponse.json({ checked, changed, failed, skipped, refusedAccounts: [...refused], ...(unreachable ? { stopped: "CCAvenue unreachable" } : {}) });
  } catch (err) {
    console.error("[cron/payment-status POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
