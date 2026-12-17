// CCAvenue posts the payment result here (redirect + cancel URL; form field `encResp`), then the
// student's browser is sent on to their result page. Public on purpose (it is CCAvenue's browser
// post) - what makes it trustworthy is that `encResp` decrypts with this college's Working Key and
// names an order we created, for the amount we asked (`settlePayment`). Anything else changes nothing.
// Used by the fees account's return address and the exam fee account's.

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify } from "@/lib/notify";
import { ccavDecrypt, ccavParseResponse } from "./ccavenue";
import { activeCcavenue, appBaseUrl, gatewayOf, paymentOf, paymentRefs, type GatewayKind } from "./server";
import { settlePayment } from "./settle";

export async function handleCcavenueReturn(request: Request, params: Promise<{ collegeId: string }>, kind: GatewayKind): Promise<NextResponse> {
  const base = appBaseUrl(request);
  // Not a 303: the browser arrives here from CCAvenue's site, so a redirect straight to the page would go without
  // the SameSite=strict sign-in cookie (the student looks logged out). A tiny page of ours sends the browser on
  // instead - that navigation starts on our own site, so the cookie goes with it.
  const go = (path: string) => bounce(`${base}${path}`);
  try {
    const { collegeId } = await params;
    const form = await request.formData();
    const encResp = String(form.get("encResp") ?? "");
    const db = getAdminDb();
    const account = await activeCcavenue(db, collegeId, kind);
    if (!account || !encResp) return go("/student/payments?result=unknown");

    let plain: string;
    try { plain = ccavDecrypt(encResp, account.workingKey); }
    catch { console.warn("[public/ccavenue-response] undecryptable response for", collegeId); return go("/student/payments?result=unknown"); }
    const r = ccavParseResponse(plain);
    if (!r.orderId) return go("/student/payments?result=unknown");

    // An answer made with one account's key can only settle that account's payments.
    const order = await paymentRefs(db, collegeId).payments.doc(r.orderId).get();
    if (!order.exists || gatewayOf(paymentOf(order.id, order.data()).purpose) !== kind) return go("/student/payments?result=unknown");

    const settled = await settlePayment(db, collegeId, r);
    if (!settled) return go("/student/payments?result=unknown");
    const p = settled.payment;
    if (settled.changed) {
      await writeAuditLogSafe(db, collegeId, {
        action: `PAYMENT_${p.status}`, performedBy: p.studentUid, performedByName: p.studentName, targetId: p.id,
        details: { amount: p.amount, trackingId: p.trackingId ?? "", bankRefNo: p.bankRefNo ?? "", purpose: p.purpose.label, gatewayStatus: r.orderStatus, ...(p.failureMessage ? { note: p.failureMessage } : {}) },
      });
      if (settled.newlyPaid && p.studentUid) {
        await notify(db, collegeId, p.studentUid, "PAYMENT_RECEIVED", "Payment received",
          `₹${p.amount} paid for ${p.purpose.label} (CCAvenue ref ${p.trackingId}).`, `/student/payments/${encodeURIComponent(p.id)}`);
      }
      // Paid twice: the payment carries `needsRefund` - Accounts sees it flagged on their Payments page.
    }
    // Paid from the fee counter's QR: back to that payment's own page (the phone may not be signed in).
    if (p.counter?.token) return go(`/pay/${encodeURIComponent(collegeId)}/${encodeURIComponent(p.id)}?k=${p.counter.token}`);
    return go(`/student/payments/${encodeURIComponent(p.id)}`);
  } catch (err) {
    console.error("[public/ccavenue-response POST]", err);
    return go("/student/payments?result=unknown");
  }
}

function bounce(url: string): NextResponse {
  const safe = url.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="0;url=${safe}"><title>Returning to FMS</title>
<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;color:#334}</style></head>
<body><p>Returning to FMS&hellip; <a href="${safe}">Continue</a></p><script>location.replace(${JSON.stringify(url)});</script></body></html>`;
  return new NextResponse(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
