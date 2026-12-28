export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { DOCUMENT_AUTHOR_ROLES, DOCUMENT_READER_ROLES, DOCUMENT_SENDER_ROLES } from "@/lib/officialDocuments/roles";
import { authoredBy, createDocument, inbox, listDocuments, profileOf, seesAllDocuments, sentByMyRoles } from "@/lib/officialDocuments/server";
import { examCircularsFor } from "@/lib/studentNotices/server";
import { actorOf, authorDepartmentsOf, documentErrorResponse } from "@/lib/officialDocuments/http";
import { authorRoleOf } from "@/lib/officialDocuments/roles";

// GET: the College Office / Principal / VP see every document (?status= narrows); everyone else gets their inbox -
// the published documents addressed to them.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...DOCUMENT_READER_ROLES);
    const db = getAdminDb();
    const departments = await authorDepartmentsOf(db, session);
    const viewer = { uid: session.uid, role: session.role, realRole: session.realRole, roles: session.roles, departments };
    // What this person may do, from every role they hold (not only the one they are working as).
    const held = [session.role, session.realRole ?? "", ...(session.roles ?? [])];
    // The sender roles this person acts as (a College Admin stands in for any), so the page shows each document's own buttons.
    const senderRoles = held.includes("COLLEGE_ADMIN") ? DOCUMENT_SENDER_ROLES : DOCUMENT_SENDER_ROLES.filter((r) => held.includes(r));
    // `authorRole` + `departments` tell the page which documents are this person's to write (the College Office's, the Exam Cell's, an HOD's own).
    const can = { write: held.some((r) => DOCUMENT_AUTHOR_ROLES.includes(r)), approve: senderRoles.length > 0, senderRoles, authorRole: authorRoleOf(held), departments };
    const status = new URL(request.url).searchParams.get("status")?.trim() || undefined;
    if (seesAllDocuments(viewer)) return NextResponse.json({ documents: await listDocuments(db, session.collegeId, { status }), all: true, can });
    // A student's list also holds the Exam Cell circulars shared with them (their record is read once for both).
    if (session.role === "STUDENT" || session.role === "CLASS_LEADER") {
      const me = await profileOf(db, session.collegeId, viewer);
      const [documents, examCirculars] = await Promise.all([
        inbox(db, session.collegeId, viewer, me),
        examCircularsFor(db, session.collegeId, { target: me.kind === "STUDENT" ? me.student : undefined }),
      ]);
      return NextResponse.json({ documents, examCirculars, all: false, can });
    }
    // A sender with no page of their own (a Warden, say) also gets the documents waiting for them.
    const mine = [...(await authoredBy(db, session.collegeId, held, departments)), ...(await sentByMyRoles(db, session.collegeId, can.senderRoles))];
    const documents = [...mine.filter((d, i) => mine.findIndex((m) => m.id === d.id) === i), ...(await inbox(db, session.collegeId, viewer)).filter((d) => !mine.some((m) => m.id === d.id))];
    return NextResponse.json({ documents, all: false, can });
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
