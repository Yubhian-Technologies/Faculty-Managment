export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { VisitorPassError } from "@/lib/visitorPasses/rules";
import { appUrlOf, authenticate, collegeFor, failure, isId, readJson } from "@/lib/visitorPasses/http";
import { canView, decide, passesCol, sendWhatsappFor, toView } from "@/lib/visitorPasses/server";
import type { VisitorPass } from "@/types/visitorPass";

// One visitor pass: GET (applicant, host, approver, the gate, leadership - anyone else gets not found);
// POST {action: APPROVE | REJECT | CANCEL | REVOKE | RESEND, remark?}.
type Params = { params: Promise<{ id: string }> };
const notFound = () => new VisitorPassError("Visitor pass not found. It may have been deleted.", 404, "NOT_FOUND");

async function load(db: FirebaseFirestore.Firestore, collegeId: string, id: string) {
  if (!isId(id)) throw notFound();
  const pass = (await passesCol(db, collegeId).doc(id).get()).data() as VisitorPass | undefined;
  if (!pass) throw notFound();
  return pass;
}

export async function GET(request: Request, { params }: Params) {
  try {
    const { db, actor } = await authenticate();
    const pass = await load(db, collegeFor(actor, new URL(request.url).searchParams.get("c")), (await params).id);
    const v = await canView(db, actor, pass);
    if (!v.ok) throw notFound();
    return NextResponse.json({ pass: toView(pass, actor, appUrlOf(request), v) });
  } catch (err) {
    return failure(err, "college/visitor-passes/[id] GET");
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    const { db, actor } = await authenticate();
    const { id } = await params;
    const body = await readJson(request);
    const action = String(body.action ?? "");
    const appUrl = appUrlOf(request);
    if (action === "RESEND") {
      const pass = await load(db, collegeFor(actor, new URL(request.url).searchParams.get("c")), id);
      const v = await canView(db, actor, pass);
      if (!v.ok) throw notFound();
      if (!toView(pass, actor, appUrl, v).actions.includes("RESEND")) throw new VisitorPassError("This pass can't be sent again.", 409, "CONFLICT");
      const result = await sendWhatsappFor(db, pass, appUrl, (pass.whatsapp?.attempt ?? 0) + 1);
      if (!result) throw new VisitorPassError("WhatsApp is off for this college. Share the pass link instead.", 409, "WHATSAPP_OFF");
      if (result.status !== "SENT") throw new VisitorPassError(`Unable to send on WhatsApp. ${result.error ?? ""}`.trim(), 409, "WHATSAPP_FAILED");
      return NextResponse.json({ ok: true });
    }
    if (!["APPROVE", "REJECT", "CANCEL", "REVOKE"].includes(action)) throw new VisitorPassError("Select an action.");
    const pass = await decide(db, actor, id, action as "APPROVE" | "REJECT" | "CANCEL" | "REVOKE", body.remark, appUrl);
    return NextResponse.json({ pass: toView(pass, actor, appUrl, await canView(db, actor, pass)) });
  } catch (err) {
    return failure(err, "college/visitor-passes/[id] POST");
  }
}
