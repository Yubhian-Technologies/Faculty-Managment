export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { hasStatusAccess } from "@/lib/status/statusAccess";
import { collectDataStatus, type DataStatusResult } from "@/lib/status/dataSets";

// Status page > Data Status: live record counts per kind of imported data, per shown college (VIT, VWU).
// COUNT() aggregations only (lib/status/dataSets.ts). An answer is kept 60 seconds per server instance, so
// several viewers or repeated presses of Refresh do not repeat the counts; `?force=1` skips that after 15 seconds.
const TTL_MS = 60_000;
const FORCE_MIN_MS = 15_000;
let cached: DataStatusResult | null = null;

export async function GET(request: Request) {
  try {
    if (!(await hasStatusAccess())) return NextResponse.json({ error: "Enter the passcode to continue." }, { status: 401 });
    const force = new URL(request.url).searchParams.get("force") === "1";
    const age = cached ? Date.now() - cached.at : Infinity;
    if (cached && age < TTL_MS && !(force && age >= FORCE_MIN_MS)) return NextResponse.json({ ...cached, cachedResult: true });
    cached = await collectDataStatus(getAdminDb());
    return NextResponse.json({ ...cached, cachedResult: false });
  } catch (err) {
    console.error("[status-data]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
