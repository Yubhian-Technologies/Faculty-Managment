export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { DOCUMENT_APPROVER_ROLES, DOCUMENT_AUTHOR_ROLES } from "@/lib/officialDocuments/roles";
import { transition } from "@/lib/officialDocuments/server";
import type { DocumentAction } from "@/lib/officialDocuments/rules";
import { actorOf, documentErrorResponse } from "@/lib/officialDocuments/http";

const ACTIONS: DocumentAction[] = ["SUBMIT", "WITHDRAW_FROM_APPROVAL", "APPROVE", "RETURN", "PUBLISH", "WITHDRAW"];

// POST { action, remarks? }. The College Office submits / publishes / withdraws; only the Principal (or Vice Principal) approves or returns.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = (await readJsonBody(request)) as { action?: string; remarks?: string };
    const action = ACTIONS.find((a) => a === body?.action);
    if (!action) return NextResponse.json({ error: "Select what to do with the document." }, { status: 400 });
    // Only the Principal / Vice Principal approve or return; every other step is the College Office's.
    const session = await requireCollegeMember(...(action === "APPROVE" || action === "RETURN" ? DOCUMENT_APPROVER_ROLES : DOCUMENT_AUTHOR_ROLES));
    const db = getAdminDb();
    const doc = await transition(db, session.collegeId, id, action, await actorOf(db, session), { remarks: body?.remarks });
    return NextResponse.json({ document: doc });
  } catch (err) {
    return documentErrorResponse(err, "action");
  }
}
