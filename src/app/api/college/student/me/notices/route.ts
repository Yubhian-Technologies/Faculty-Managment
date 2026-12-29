export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { documentErrorResponse } from "@/lib/officialDocuments/http";
import { MAX_FEED_ITEMS } from "@/lib/studentNotices/rules";
import { markNoticesRead, studentNotices } from "@/lib/studentNotices/server";

// The signed-in student's recent circulars and notices (bell, menu badge, New tags). Always the session's own uid.
export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT", "CLASS_LEADER");
    return NextResponse.json({ notices: await studentNotices(getAdminDb(), session.collegeId, session.uid) });
  } catch (err) {
    return documentErrorResponse(err, "student notices GET");
  }
}

// POST { keys }: the notices the student has opened (or every one listed, for Mark All Read).
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("STUDENT", "CLASS_LEADER");
    const { keys } = (await readJsonBody(request)) as { keys?: unknown };
    if (!Array.isArray(keys) || keys.length === 0 || keys.length > MAX_FEED_ITEMS || !keys.every((k) => typeof k === "string")) {
      return NextResponse.json({ error: "Select the notices to mark as read." }, { status: 400 });
    }
    await markNoticesRead(getAdminDb(), session.collegeId, session.uid, keys as string[]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return documentErrorResponse(err, "student notices POST");
  }
}
