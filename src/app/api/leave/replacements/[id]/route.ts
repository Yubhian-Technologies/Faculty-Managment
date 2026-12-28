export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { actOnReplacement } from "@/lib/leave/longLeaveReplacement";
import { leaveRouteError } from "@/lib/leave/otherGrantRoute";

// POST { action: "APPLY" | "HAND_BACK" }
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "PANEL_MEMBER", "COLLEGE_STAFF");
    const body = (await readJsonBody(request)) as { action?: unknown };
    if (body.action !== "APPLY" && body.action !== "HAND_BACK") {
      return NextResponse.json({ error: "Choose Apply or Hand Back." }, { status: 400 });
    }
    const result = await actOnReplacement(getAdminDb(), session, (await params).id, body.action);
    return result.ok ? NextResponse.json(result.data) : NextResponse.json({ error: result.error }, { status: result.status });
  } catch (err) {
    return leaveRouteError(err, "leave/replacements POST");
  }
}
