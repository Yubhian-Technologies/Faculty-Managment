export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure, readJson } from "@/lib/http/collegeRoute";
import { studentEventOverview, studentForm, submitRegistration } from "@/lib/cells/registrationService";

type Ctx = { params: Promise<{ eventId: string }> };

// One event's form for the student: the questions, their own details (filled from their record) and their registration.
export async function GET(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const { eventId } = await params;
    const user = await actingUser(db, session);
    if (new URL(request.url).searchParams.get("view") === "overview") return NextResponse.json({ event: await studentEventOverview(db, user, eventId) });
    return NextResponse.json(await studentForm(db, user, eventId));
  } catch (err) {
    return failure(err, "college/student/cells/[eventId] GET");
  }
}

// Registers, or changes the answers until registration closes. Only the extra questions are sent: the details come from the record.
export async function POST(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const { eventId } = await params;
    const body = (await readJson(request)) as { answers?: unknown };
    return NextResponse.json({ registration: await submitRegistration(db, await actingUser(db, session), eventId, body.answers) }, { status: 201 });
  } catch (err) {
    return failure(err, "college/student/cells/[eventId] POST");
  }
}
