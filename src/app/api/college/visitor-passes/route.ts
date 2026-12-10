export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { applicantRoleOf, STAGE_LABEL } from "@/lib/visitorPasses/rules";
import { appUrlOf, authenticate, failure, readJson } from "@/lib/visitorPasses/http";
import { applyForPass, canView, isDesk, isLeadership, listFor, loadLocationSettings, loadSettings, registerFor, toView } from "@/lib/visitorPasses/server";

// Visitor passes (lib/visitorPasses): GET ?view=context | mine | approvals | meet | inside | today | register&date=;
// POST = a staff member applies for a visitor's pass (routed by the College Admin's settings; no approval = issued).
export async function GET(request: Request) {
  try {
    const { db, actor } = await authenticate();
    const url = new URL(request.url);
    const view = url.searchParams.get("view") ?? "mine";
    if (view === "context") {
      if (actor.deskColleges && actor.locationId) {
        const loc = await loadLocationSettings(db, actor.locationId);
        return NextResponse.json({
          applicantRole: null, approvalStage: null, approvalLabel: null, gates: loc.gates, maxDays: loc.maxDays, isDesk: true, isLeadership: false,
          uid: actor.uid, collegeName: "", colleges: actor.deskColleges.map((c) => ({ id: c.id, name: c.name })),
        });
      }
      const settings = await loadSettings(db, actor.collegeId);
      const role = applicantRoleOf(actor.roles);
      const collegeName = ((await db.collection("colleges").doc(actor.collegeId).get()).data()?.name as string | undefined) ?? "";
      return NextResponse.json({ colleges: [],
        applicantRole: role, approvalStage: role ? settings.routing[role] : null, approvalLabel: role ? STAGE_LABEL[settings.routing[role]] : null,
        gates: settings.gates, maxDays: settings.maxDays, isDesk: isDesk(actor), isLeadership: isLeadership(actor), uid: actor.uid, collegeName,
      });
    }
    const list = view === "register" ? await registerFor(db, actor, url.searchParams.get("date") ?? "") : await listFor(db, actor, view);
    const appUrl = appUrlOf(request);
    const passes = await Promise.all(list.map(async (p) => { const v = await canView(db, actor, p); return toView(p, actor, appUrl, v); }));
    return NextResponse.json({ passes });
  } catch (err) {
    return failure(err, "college/visitor-passes GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, actor } = await authenticate();
    const pass = await applyForPass(db, actor, await readJson(request), appUrlOf(request));
    return NextResponse.json({ pass: toView(pass, actor, appUrlOf(request), { host: pass.hostUids.includes(actor.uid) }) }, { status: 201 });
  } catch (err) {
    return failure(err, "college/visitor-passes POST");
  }
}
