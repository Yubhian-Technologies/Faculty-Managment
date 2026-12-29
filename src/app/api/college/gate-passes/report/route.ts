export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { actingUser, authenticate, failure } from "@/lib/gatePasses/http";
import { toView } from "@/lib/gatePasses/queries";
import { collegeReport } from "@/lib/gatePasses/report";
import { depsOf } from "@/lib/gatePasses/wiring";

// GET ?from=YYYY-MM-DD&to=YYYY-MM-DD (default today, at most 31 days) -> { passes, truncated }
// Every gate pass of the college in the range, for the Principal / Vice Principal. Read only.
export async function GET(request: Request) {
  try {
    const session = await authenticate("PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const deps = depsOf(db);
    const now = deps.clock.now();
    const params = new URL(request.url).searchParams;
    const from = params.get("from") || istDateKey(now);
    const to = params.get("to") || from;
    const { passes, truncated } = await collegeReport(deps.store, await actingUser(db, session), from, to);
    return NextResponse.json({ passes: passes.map((p) => toView(p, now)), truncated });
  } catch (err) {
    return failure(err, "college/gate-passes/report GET");
  }
}
