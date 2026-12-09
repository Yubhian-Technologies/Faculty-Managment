export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { appUrlOf, authenticate, failure, readJson } from "@/lib/visitorPasses/http";
import { createWalkIn, toView } from "@/lib/visitorPasses/server";

// The gate lets in a visitor who came without a pass (a purpose, or someone they know): issued and let in at once,
// the host notified. Visitor Pass Admin only (server.ts createWalkIn).
export async function POST(request: Request) {
  try {
    const { db, actor } = await authenticate();
    const pass = await createWalkIn(db, actor, await readJson(request), appUrlOf(request));
    return NextResponse.json({ pass: toView(pass, actor, appUrlOf(request)) }, { status: 201 });
  } catch (err) {
    return failure(err, "college/visitor-passes/walk-in POST");
  }
}
