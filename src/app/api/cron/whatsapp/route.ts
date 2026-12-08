export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { makeBudget } from "@/lib/whatsapp/singleSend";
import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { treeexConfigured } from "@/lib/whatsapp/treeex";
import { MESSAGE_KINDS } from "@/lib/whatsapp/rules";
import { loadCollegeSettings, loadEffectiveTemplates, loadTemplates, planFor, sweepWhatsappCollege } from "@/lib/whatsapp/server";
import { refreshOpenCampaigns } from "@/lib/whatsapp/midReportServer";

// Every 15 minutes (functions/src/index.ts whatsappSweep, Bearer CRON_SECRET): each college's automatic WhatsApp
// messages to parents that are due now (lib/whatsapp/server.ts), then the progress of batches still running, and the
// delivery status of HOD WhatsApp Notification campaigns (read only - lib/whatsapp/midReportServer.ts).
// ?dryRun=1&collegeId=...[&date=YYYY-MM-DD] (same secret) lists who WOULD get each message that day - nothing is sent or written.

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
  const started = Date.now();
  if (!isAuthorized(request)) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  try {
    const db = getAdminDb();
    const sp = new URL(request.url).searchParams;
    const templates = await loadTemplates(db);

    if (sp.get("dryRun") === "1") {
      const collegeId = sp.get("collegeId") ?? "";
      if (!collegeId) return NextResponse.json({ error: "Give the collegeId for a dry run." }, { status: 400 });
      const [s, own] = await Promise.all([loadCollegeSettings(db, collegeId), loadEffectiveTemplates(db, collegeId, templates)]);
      const asked = sp.get("date") ?? "";
      const date = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : istDateKey();
      const out: Record<string, unknown> = {};
      for (const kind of MESSAGE_KINDS) {
        const t = own[kind] ?? { template: "(not set)", languageCode: "en", variables: [] };
        const p = await planFor(db, collegeId, kind, t, s, date);
        out[kind] = { students: p.students, messages: p.planned.length, noNumber: p.noNumber, sample: p.planned.slice(0, 5).map((x) => ({ rollNumber: x.rollNumber, to: x.to.replace(/\d(?=\d{4})/g, "X"), variables: x.variables })) };
      }
      return NextResponse.json({ date, dryRun: true, ...out });
    }

    if (!treeexConfigured()) return NextResponse.json({ skipped: "TREEEX_API_KEY not set" });
    // HOD WhatsApp Notifications (on demand): only READ the delivery status of campaigns the HODs already sent -
    // nothing is ever sent from here.
    const tracked: Record<string, number> = {};
    for (const c of (await db.collection("colleges").select().get()).docs) {
      const n = await refreshOpenCampaigns(db, c.id).catch((e) => { console.error("[cron/whatsapp] campaigns", c.id, (e as Error).message); return 0; });
      if (n) tracked[c.id] = n;
    }
    // Each college's own templates (else the group default) are read per college in sweepWhatsappCollege.
    const colleges = await db.collection("colleges").select().get();
    // One sending window for the whole tick (every college), well inside maxDuration: messages still queued at the end
    // go on the next tick.
    const budget = makeBudget(Math.max(30_000, 240_000 - (Date.now() - started)));
    const results: Record<string, unknown> = {};
    const failed: string[] = [];
    for (const c of colleges.docs) {
      try {
        const r = await sweepWhatsappCollege(db, c.id, templates, new Date(), budget);
        if (r.ran.length || r.polled) results[c.id] = { ran: r.ran.map((x) => ({ kind: x.kind, status: x.status, recipients: x.recipients, error: x.error })), polled: r.polled };
      } catch (e) {
        failed.push(c.id);
        console.error("[cron/whatsapp]", c.id, e);
      }
    }
    return NextResponse.json({ results, failed, tracked }, { status: failed.length ? 500 : 200 });
  } catch (err) {
    console.error("[cron/whatsapp POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
