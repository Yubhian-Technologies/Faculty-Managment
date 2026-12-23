export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { DOCUMENT_AUTHOR_ROLES } from "@/lib/officialDocuments/roles";
import { cleanRecipients, hasAnyRecipient } from "@/lib/officialDocuments/rules";
import { resolveRecipients } from "@/lib/officialDocuments/recipients";
import { documentErrorResponse } from "@/lib/officialDocuments/http";

// POST { to, copyTo }: how many people the document would reach, before it is sent. Writes nothing.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...DOCUMENT_AUTHOR_ROLES);
    const body = (await readJsonBody(request)) as { to?: unknown; copyTo?: unknown };
    const db = getAdminDb();
    const [to, copyTo] = [cleanRecipients(body?.to), cleanRecipients(body?.copyTo)];
    const [a, b] = await Promise.all([
      hasAnyRecipient(to) ? resolveRecipients(db, session.collegeId, to) : null,
      hasAnyRecipient(copyTo) ? resolveRecipients(db, session.collegeId, copyTo) : null,
    ]);
    const total = new Set([...(a?.uids ?? []), ...(b?.uids ?? [])]).size;
    return NextResponse.json({ to: a?.counts ?? null, copyTo: b?.counts ?? null, total, studentsWithoutLogin: (a?.studentsWithoutLogin ?? 0) + (b?.studentsWithoutLogin ?? 0) });
  } catch (err) {
    return documentErrorResponse(err, "recipients preview");
  }
}
