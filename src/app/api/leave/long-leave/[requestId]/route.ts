export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { planView, savePlan } from "@/lib/leave/longLeaveReplacement";
import { leaveRouteError } from "@/lib/leave/otherGrantRoute";

type Ctx = { params: Promise<{ requestId: string }> };

// The HOD's replacement plan for one long leave: the person's teaching assignments and who takes each.
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const result = await planView(getAdminDb(), session, (await params).requestId);
    return result.ok ? NextResponse.json(result.data) : NextResponse.json({ error: result.error }, { status: result.status });
  } catch (err) {
    return leaveRouteError(err, "leave/long-leave GET");
  }
}

// PUT { picks: [{ assignmentId, toFacultyId }] } - an empty toFacultyId removes a pick.
export async function PUT(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const body = (await readJsonBody(request)) as { picks?: unknown };
    const picks = Array.isArray(body.picks) ? body.picks.slice(0, 50) : [];
    const valid = picks.every((p): p is { assignmentId: string; toFacultyId: string } =>
      !!p && typeof (p as { assignmentId?: unknown }).assignmentId === "string" && /^[A-Za-z0-9_-]{1,200}$/.test((p as { assignmentId: string }).assignmentId)
      && typeof (p as { toFacultyId?: unknown }).toFacultyId === "string");
    if (!picks.length || !valid) return NextResponse.json({ error: "Select a replacement faculty member." }, { status: 400 });
    const result = await savePlan(getAdminDb(), session, (await params).requestId, picks as { assignmentId: string; toFacultyId: string }[]);
    return result.ok ? NextResponse.json(result.data) : NextResponse.json({ error: result.error }, { status: result.status });
  } catch (err) {
    return leaveRouteError(err, "leave/long-leave PUT");
  }
}
