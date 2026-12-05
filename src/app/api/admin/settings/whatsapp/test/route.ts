export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { sendTemplate, TreeexError } from "@/lib/whatsapp/treeex";
import { buildVariables, MESSAGE_KINDS, toE164, VARIABLE_KEYS, type MessageKind } from "@/lib/whatsapp/rules";
import { loadEffectiveTemplates, loadTemplates, templatesRef } from "@/lib/whatsapp/server";

// Super Admin: send ONE test of a saved template to a number, filled with sample values (POST /v1/messages), and
// keep its message id so Check Status (test/[messageId]) can read where it is. 202 from Treeex = queued, not delivered.

export async function POST(request: Request) {
  try {
    const session = await requireSuperAdmin();
    const body = (await readJsonBody(request)) as { kind?: unknown; to?: unknown; collegeId?: unknown; template?: unknown };
    const kind = String(body.kind ?? "") as MessageKind;
    if (!MESSAGE_KINDS.includes(kind)) return NextResponse.json({ error: "Select the message to test." }, { status: 400 });
    const to = toE164(body.to);
    if (!to) return NextResponse.json({ error: "Enter a 10-digit mobile number." }, { status: 400 });
    const db = getAdminDb();
    // A college's own template (else the group default); with `collegeId` the saved one of that college.
    const collegeId = typeof body.collegeId === "string" ? body.collegeId : "";
    const t = (collegeId ? await loadEffectiveTemplates(db, collegeId) : await loadTemplates(db))[kind];
    if (!t) return NextResponse.json({ error: "Save this message's template first." }, { status: 400 });
    const variables = buildVariables(t.variables, Object.fromEntries(VARIABLE_KEYS[kind].map((v) => [v.key, v.sample])));
    // One key per test click (the minute), so a double click doesn't send twice.
    const idempotencyKey = `WA-TEST-${collegeId || "ALL"}-${kind}-${to.slice(-10)}-${new Date().toISOString().slice(0, 16)}`;
    try {
      // By Template ID + Channel ID when set (as the HOD module sends) - no name lookup in the workspace.
      const r = await sendTemplate({ to, template: t.template, templateId: t.templateId, channelId: t.channelId, languageCode: t.languageCode, variables, idempotencyKey });
      await templatesRef(db).collection("tests").doc(r.messageId || idempotencyKey).set({ kind, to, template: t.template, ...(collegeId ? { collegeId } : {}), variables, at: new Date(), by: session.uid, status: r.status });
      return NextResponse.json({ messageId: r.messageId, status: r.status, idempotentReplay: r.idempotentReplay, variables });
    } catch (e) {
      if (e instanceof TreeexError) return NextResponse.json({ error: `Unable to send the test: ${e.message}`, code: e.code }, { status: e.status === 429 ? 429 : 409 });
      throw e;
    }
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    if (err instanceof Error && err.message === "UNAUTHORIZED") return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[admin/settings/whatsapp/test POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
