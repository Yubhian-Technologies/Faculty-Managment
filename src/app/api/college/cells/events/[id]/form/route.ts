export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { ApprovalError } from "@/lib/approvals";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure, readJson } from "@/lib/http/collegeRoute";
import { getForm, saveForm, setClosed } from "@/lib/cells/registrationService";

type Ctx = { params: Promise<{ id: string }> };

// The registration form of an approved cell event. GET: whoever may see the event. PUT: the coordinator who raised it (or the
// Faculty Head) builds or changes it. PATCH {closed}: closes registration early, or reopens it.
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const { id } = await params;
    return NextResponse.json({ form: await getForm(db, await actingUser(db, session), id) });
  } catch (err) {
    return failure(err, "college/cells/events/[id]/form GET");
  }
}

export async function PUT(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    const { id } = await params;
    return NextResponse.json({ form: await saveForm(db, await actingUser(db, session), id, await readJson(request)) });
  } catch (err) {
    return failure(err, "college/cells/events/[id]/form PUT");
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    const { id } = await params;
    const body = (await readJson(request)) as { closed?: unknown };
    if (typeof body.closed !== "boolean") throw new ApprovalError("INVALID", "Choose whether to close or reopen registration.", 400);
    return NextResponse.json({ form: await setClosed(db, await actingUser(db, session), id, body.closed) });
  } catch (err) {
    return failure(err, "college/cells/events/[id]/form PATCH");
  }
}
