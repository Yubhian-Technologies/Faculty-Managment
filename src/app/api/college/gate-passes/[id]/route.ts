export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, authenticate, failure, GATE_PASS_ROLES, readJson, viewer } from "@/lib/gatePasses/http";
import { getPass, monthHistory, toView, withPermissionCover } from "@/lib/gatePasses/queries";
import { decide } from "@/lib/gatePasses/service";
import { depsOf } from "@/lib/gatePasses/wiring";

// One gate pass.
//   GET   the pass (its student, its class in-charge / mentor, or the HOD of its department)
//   GET   ?view=month  { passes } - the student's other passes of that month, for the same people
//   POST  { action: "APPROVE" | "REJECT" | "CANCEL" | "REVOKE", remark? }

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await authenticate(...GATE_PASS_ROLES);
    const db = getAdminDb();
    const deps = depsOf(db);
    const user = viewer(session);
    const now = deps.clock.now();
    if (new URL(request.url).searchParams.get("view") === "month") {
      return NextResponse.json({ passes: (await monthHistory(deps, user, id)).map((p) => toView(p, now)) });
    }
    const pass = await withPermissionCover(deps.directory, await getPass(deps, user, id), now);
    return NextResponse.json({ pass: toView(pass, now) });
  } catch (err) {
    return failure(err, "college/gate-passes/[id] GET");
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await authenticate(...GATE_PASS_ROLES);
    const db = getAdminDb();
    const deps = depsOf(db);
    const pass = await decide(deps, await actingUser(db, session), id, await readJson(request));
    return NextResponse.json({ pass: toView(pass, deps.clock.now()) });
  } catch (err) {
    return failure(err, "college/gate-passes/[id] POST");
  }
}
