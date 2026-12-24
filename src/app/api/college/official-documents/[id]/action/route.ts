export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { DOCUMENT_EDITOR_ROLES } from "@/lib/officialDocuments/roles";
import { transition } from "@/lib/officialDocuments/server";
import type { DocumentAction } from "@/lib/officialDocuments/rules";
import { actorOf, documentErrorResponse } from "@/lib/officialDocuments/http";

const ACTIONS: DocumentAction[] = ["SUBMIT", "WITHDRAW_FROM_APPROVAL", "APPROVE", "RETURN", "PUBLISH", "WITHDRAW"];

// POST { action, remarks? }. The College Office submits / withdraws; the sender chosen on the document approves or returns it;
// either of them publishes. The server checks each action against the document.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = (await readJsonBody(request)) as { action?: string; remarks?: string; version?: number };
    const action = ACTIONS.find((a) => a === body?.action);
    if (!action) return NextResponse.json({ error: "Select what to do with the document." }, { status: 400 });
    const session = await requireCollegeMember(...DOCUMENT_EDITOR_ROLES);
    const db = getAdminDb();
    const doc = await transition(db, session.collegeId, id, action, await actorOf(db, session), { remarks: body?.remarks, version: Number.isInteger(body?.version) ? body.version : undefined });
    return NextResponse.json({ document: doc });
  } catch (err) {
    return documentErrorResponse(err, "action");
  }
}
