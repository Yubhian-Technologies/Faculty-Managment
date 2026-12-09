export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { clientIp, rateLimit } from "@/lib/security/rateLimit";
import { CODE_RE, hostLabel, publicState } from "@/lib/visitorPasses/rules";
import { codesCol, passesCol } from "@/lib/visitorPasses/server";
import type { PublicVisitorPass, VisitorPass } from "@/types/visitorPass";

// The visitor's own pass, opened from the link sent to them (its random 20-character code is the only key).
// Shows what the gate needs to see on their phone - never the mobile number, the applicant or anyone's id.
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  try {
    const limited = rateLimit(`visitor-pass:${clientIp(request)}`, 120, 600_000);
    if (!limited.ok) return NextResponse.json({ error: "Too many requests. Try again in a few minutes." }, { status: 429 });
    const { code } = await params;
    if (!CODE_RE.test(code)) return NextResponse.json({ error: "Visitor pass not found." }, { status: 404 });
    const db = getAdminDb();
    const link = (await codesCol(db).doc(code).get()).data() as { collegeId: string; passId: string } | undefined;
    const p = link ? ((await passesCol(db, link.collegeId).doc(link.passId).get()).data() as VisitorPass | undefined) : undefined;
    if (!link || !p) return NextResponse.json({ error: "Visitor pass not found." }, { status: 404 });
    const collegeName = ((await db.collection("colleges").doc(link.collegeId).get()).data()?.name as string | undefined) ?? "";
    const pass: PublicVisitorPass = {
      passNumber: p.passNumber ?? "", visitorName: p.visitor.name, people: p.visitor.people, hostLabel: hostLabel(p), collegeName,
      purpose: p.visitor.purpose, validFrom: p.validFrom, validTo: p.validTo, fromTime: p.fromTime, toTime: p.toTime,
      state: publicState(p, istDateKey(), istTimeHHMM()), serverTime: new Date().toISOString(),
    };
    return NextResponse.json({ pass }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[public/visitor-pass GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
