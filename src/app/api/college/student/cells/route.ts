export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure } from "@/lib/http/collegeRoute";
import { listEventsForStudent, listForStudent } from "@/lib/cells/registrationService";

// Cell events with registration open for this student's year and department, and whether they registered. The student is
// always resolved from the login.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const user = await actingUser(db, session);
    // ?view=all: every approved event of this student's audience (the page); default: only those with registration open.
    if (new URL(request.url).searchParams.get("view") === "all") return NextResponse.json({ events: await listEventsForStudent(db, user) });
    return NextResponse.json({ events: await listForStudent(db, user) });
  } catch (err) {
    return failure(err, "college/student/cells GET");
  }
}
