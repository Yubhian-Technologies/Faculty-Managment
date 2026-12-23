export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { DOCUMENT_APPROVER_ROLES, DOCUMENT_AUTHOR_ROLES, DOCUMENT_READER_ROLES } from "@/lib/officialDocuments/roles";
import { createDocument, inbox, listDocuments, seesAllDocuments } from "@/lib/officialDocuments/server";
import { actorOf, documentErrorResponse } from "@/lib/officialDocuments/http";

// GET: the College Office / Principal / VP see every document (?status= narrows); everyone else gets their inbox -
// the published documents addressed to them.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...DOCUMENT_READER_ROLES);
    const db = getAdminDb();
    const viewer = { uid: session.uid, role: session.role, realRole: session.realRole, roles: session.roles };
    // What this person may do, from every role they hold (not only the one they are working as).
    const held = [session.role, ...(session.roles ?? [])];
    const can = { write: held.some((r) => DOCUMENT_AUTHOR_ROLES.includes(r)), approve: held.some((r) => DOCUMENT_APPROVER_ROLES.includes(r)) };
    const status = new URL(request.url).searchParams.get("status")?.trim() || undefined;
    if (seesAllDocuments(viewer)) return NextResponse.json({ documents: await listDocuments(db, session.collegeId, { status }), all: true, can });
    return NextResponse.json({ documents: await inbox(db, session.collegeId, viewer), all: false, can });
  } catch (err) {
    return documentErrorResponse(err, "GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...DOCUMENT_AUTHOR_ROLES);
    const db = getAdminDb();
    const doc = await createDocument(db, session.collegeId, await actorOf(db, session), await readJsonBody(request));
    return NextResponse.json({ document: doc }, { status: 201 });
  } catch (err) {
    return documentErrorResponse(err, "POST");
  }
}
