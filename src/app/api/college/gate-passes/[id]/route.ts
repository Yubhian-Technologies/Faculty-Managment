export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, authenticate, failure, GATE_PASS_ROLES, readJson } from "@/lib/gatePasses/http";
import { getPass, toView } from "@/lib/gatePasses/queries";
import { decide } from "@/lib/gatePasses/service";
import { depsOf } from "@/lib/gatePasses/wiring";

// One gate pass.
//   GET   the pass (its student, its class in-charge / mentor, or the HOD of its department)
//   POST  { action: "APPROVE" | "REJECT" | "CANCEL" | "REVOKE", remark? }

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await authenticate(...GATE_PASS_ROLES);
    const db = getAdminDb();
    const deps = depsOf(db);
    const pass = await getPass(deps, await actingUser(db, session), id);
    return NextResponse.json({ pass: toView(pass, deps.clock.now()) });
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
