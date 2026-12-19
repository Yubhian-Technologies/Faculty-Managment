export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { hasStatusAccess } from "@/lib/status/statusAccess";
import { REFRESH_MS, collectStatus, type StatusSnapshot } from "@/lib/status/collectStatus";

// The status page's one data call. Needs the passcode cookie (api/status/unlock). Returns the stored snapshot
// (systemStatus/current: ONE document read) and rebuilds it only when it is older than REFRESH_MS - so the
// cost is bounded by time, not by how many people or tabs are looking. `?force=1` rebuilds early but never
// more often than once a minute.
const FORCE_MIN_MS = 60_000;

export async function GET(request: Request) {
  try {
    if (!(await hasStatusAccess())) return NextResponse.json({ error: "Enter the passcode to continue." }, { status: 401 });
    const db = getAdminDb();
    const ref = db.collection("systemStatus").doc("current");
    const stored = (await ref.get()).data() as StatusSnapshot | undefined;
    const now = Date.now();
    const age = stored ? now - stored.generatedAt : Infinity;
    const force = new URL(request.url).searchParams.get("force") === "1";
    if (stored && age < REFRESH_MS && !(force && age >= FORCE_MIN_MS)) {
      return NextResponse.json({ snapshot: stored, cached: true });
    }
    const snapshot = await collectStatus(db, stored ?? null, now);
    await ref.set(snapshot);
    return NextResponse.json({ snapshot, cached: false });
  } catch (err) {
    console.error("[status-snapshot]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
