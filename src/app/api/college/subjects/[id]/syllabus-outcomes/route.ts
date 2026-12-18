export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorName } from "@/lib/midBank/server";
import { subjectErrorResponse } from "@/lib/subjects/http";
import type { SyllabusAction } from "@/lib/subjects/syllabus";
import { ACADEMICS_ROLES, SYLLABUS_READ_ROLES } from "@/lib/subjects/syllabusServer";
import { SyllabusService } from "@/lib/subjects/services/SyllabusService";

// A subject's syllabus content - units, COs (each in a unit), CO -> PO/PSO ticks (lib/subjects/syllabus.ts).
// Business rules, state machine, optimistic concurrency and audit/notifications live in SyllabusService.

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember(...SYLLABUS_READ_ROLES);
    const data = await new SyllabusService(getAdminDb()).getDetails(session, id);
    return NextResponse.json(data);
  } catch (err) {
    return subjectErrorResponse(err, "[subjects/[id]/syllabus-outcomes GET]");
  }
}

export async function PUT(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember("HOD", ...ACADEMICS_ROLES);
    const body = (await readJsonBody(request)) as Record<string, unknown> & { baseVersion?: number };
    const db = getAdminDb();
    const name = (await actorName(db, session.collegeId, session.uid)) || session.email;
    const res = await new SyllabusService(db).saveOutcomes({
      actor: { uid: session.uid, role: session.role, collegeId: session.collegeId, name },
      subjectId: id,
      body,
    });
    return NextResponse.json(res);
  } catch (err) {
    return subjectErrorResponse(err, "[subjects/[id]/syllabus-outcomes PUT]");
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember("HOD", ...ACADEMICS_ROLES);
    const body = (await readJsonBody(request)) as { action?: string; remarks?: string; baseVersion?: number };
    const db = getAdminDb();
    const name = (await actorName(db, session.collegeId, session.uid)) || session.email;
    const res = await new SyllabusService(db).transition({
      actor: { uid: session.uid, role: session.role, collegeId: session.collegeId, name },
      subjectId: id,
      action: String(body.action ?? "") as SyllabusAction,
      remarks: body.remarks,
      baseVersion: body.baseVersion,
    });
    return NextResponse.json(res);
  } catch (err) {
    return subjectErrorResponse(err, "[subjects/[id]/syllabus-outcomes POST]");
  }
}
