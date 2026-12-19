export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { hasStatusAccess } from "@/lib/status/statusAccess";
import { campaignRow, istRangeToIso, MAX_RANGE_DAYS, parseRange, runRow, type WhatsappRow } from "@/lib/status/whatsappStats";
import { runsCol, type RunRow } from "@/lib/whatsapp/server";
import { campaignsCol, type Campaign } from "@/lib/whatsapp/midReportServer";
import { KIND_LABEL } from "@/lib/whatsapp/rules";
import { statusCollegeTag } from "@/lib/status/collegeFilter";

// Status page > WhatsApp delivery, for a date range (?from=YYYY-MM-DD&to=YYYY-MM-DD, at most 62 days).
// Reads only run and Mid-report campaign documents (their stored delivery counts), one read each - not the
// per-student messages. An answer is kept 60 seconds per server instance per range, so pressing buttons or
// several viewers do not repeat the reads. `reads` says what this answer cost.
const TTL_MS = 60_000;
const cache = new Map<string, { at: number; body: { rows: WhatsappRow[]; reads: number; from: string; to: string } }>();

export async function GET(request: Request) {
  try {
    if (!(await hasStatusAccess())) return NextResponse.json({ error: "Enter the passcode to continue." }, { status: 401 });
    const u = new URL(request.url);
    const range = parseRange(u.searchParams.get("from"), u.searchParams.get("to"));
    if (!range) return NextResponse.json({ error: `Pick a valid date range of at most ${MAX_RANGE_DAYS} days.` }, { status: 400 });

    const key = `${range.from}|${range.to}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return NextResponse.json({ ...hit.body, cached: true });

    const db = getAdminDb();
    const { start, end } = istRangeToIso(range);
    const allColleges = await db.collection("colleges").select("name").get();
    // Only VIT and VWU are shown on the status page.
    const colleges = { size: allColleges.size, docs: allColleges.docs.filter((c) => statusCollegeTag(String(c.get("name") ?? ""), c.id)) };
    let reads = allColleges.size;
    const rows: WhatsappRow[] = [];
    await Promise.all(colleges.docs.map(async (c) => {
      const college = { id: c.id, name: String(c.get("name") ?? c.id) };
      const [runSnap, campSnap] = await Promise.all([
        runsCol(db, c.id).where("date", ">=", range.from).where("date", "<=", range.to).get(),
        campaignsCol(db, c.id).where("initiatedAt", ">=", start).where("initiatedAt", "<=", end).get(),
      ]);
      reads += runSnap.size + campSnap.size;
      for (const d of runSnap.docs) {
        const r = d.data() as RunRow;
        if (r.status === "NOTHING_TO_SEND") continue;
        rows.push(runRow(college, { ...r, recipients: r.recipients ?? 0, students: r.students ?? 0 }, KIND_LABEL[r.kind] ?? r.kind));
      }
      for (const d of campSnap.docs) {
        const cm = d.data() as Campaign;
        rows.push(campaignRow(college, { at: cm.initiatedAt, counts: cm.counts as unknown as Record<string, number | undefined> }));
      }
    }));
    const body = { rows, reads, from: range.from, to: range.to };
    if (cache.size > 50) cache.clear();
    cache.set(key, { at: Date.now(), body });
    return NextResponse.json({ ...body, cached: false });
  } catch (err) {
    console.error("[status-whatsapp]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
