export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { appUrlOf, authenticate, failure, readJson } from "@/lib/visitorPasses/http";
import { scan, toView } from "@/lib/visitorPasses/server";
import type { ScanStep } from "@/lib/visitorPasses/rules";

// Scan a visitor pass (its QR link, code or pass number): {raw, check?: true} = what would happen, nothing saved;
// {raw, step: IN | MET | OUT, gate, people?, vehicle?, override?} = do it. The gate lets in / out; the host (or the
// gate for them, with a reason) marks MET. Rules: lib/visitorPasses/rules.ts scanVerdict.
export async function POST(request: Request) {
  try {
    const { db, actor } = await authenticate();
    const b = await readJson(request);
    const step = ["IN", "MET", "OUT"].includes(String(b.step)) ? (b.step as ScanStep) : undefined;
    const r = await scan(db, actor, {
      raw: String(b.raw ?? ""), step, gate: b.gate === undefined ? undefined : String(b.gate), check: b.check === true,
      people: b.people === undefined || b.people === "" ? undefined : Number(b.people),
      vehicle: b.vehicle === undefined ? undefined : String(b.vehicle), override: b.override === undefined ? undefined : String(b.override),
    });
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ ...r, pass: r.pass ? toView(r.pass, actor, appUrlOf(request), { host: r.host }) : null });
  } catch (err) {
    return failure(err, "college/visitor-passes/scan POST");
  }
}
