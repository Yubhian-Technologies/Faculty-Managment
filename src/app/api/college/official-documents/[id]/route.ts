export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { DOCUMENT_AUTHOR_ROLES, DOCUMENT_EDITOR_ROLES, DOCUMENT_READER_ROLES } from "@/lib/officialDocuments/roles";
import { canRead, deleteDocument, getDocument, updateDocument } from "@/lib/officialDocuments/server";
import { actorOf, authorDepartmentsOf, documentErrorResponse } from "@/lib/officialDocuments/http";

type Ctx = { params: Promise<{ id: string }> };
const NOT_FOUND = "Document not found. It may have been deleted.";

export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember(...DOCUMENT_READER_ROLES);
    const db = getAdminDb();
    const doc = await getDocument(db, session.collegeId, id);
    // A document the person may not read looks exactly like one that does not exist.
    if (!doc || !(await canRead(db, session.collegeId, { uid: session.uid, role: session.role, realRole: session.realRole, roles: session.roles, departments: await authorDepartmentsOf(db, session) }, doc))) {
      return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    }
    return NextResponse.json({ document: doc });
  } catch (err) {
    return documentErrorResponse(err, "GET [id]");
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember(...DOCUMENT_EDITOR_ROLES); // the office, or the sender while it waits (checked per document)
    const db = getAdminDb();
    const body = (await readJsonBody(request)) as { version?: number };
    const doc = await updateDocument(db, session.collegeId, id, await actorOf(db, session), body, Number(body?.version));
    return NextResponse.json({ document: doc });
  } catch (err) {
    return documentErrorResponse(err, "PATCH");
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember(...DOCUMENT_AUTHOR_ROLES);
    const db = getAdminDb();
    await deleteDocument(db, session.collegeId, id, await actorOf(db, session));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return documentErrorResponse(err, "DELETE");
  }
}
