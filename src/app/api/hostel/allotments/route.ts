export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { HostelRefused } from "@/lib/hostel/rules";
import { allotStudent, listAllotments, listBlocks, transferStudent, vacateStudent } from "@/lib/hostel/server";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const q = new URL(request.url).searchParams;
    let allotments = await listAllotments(db, locationId, { blockId: q.get("blockId") || undefined, collegeId: q.get("collegeId") || undefined, roomId: q.get("roomId") || undefined });
    if (actor.role === "WARDEN") {
      const mine = new Set((await listBlocks(db, locationId)).filter((b) => b.wardenUids.includes(actor.uid)).map((b) => b.id));
      allotments = allotments.filter((a) => mine.has(a.blockId));
    }
    const search = (q.get("q") ?? "").trim().toLowerCase();
    if (search) {
      allotments = allotments.filter((a) =>
        `${a.name} ${a.regdNo}`.toLowerCase().includes(search),
      );
    }
    const rawLimit = Number(q.get("limit"));
    if (Number.isFinite(rawLimit) && rawLimit > 0) {
      allotments = allotments.slice(0, Math.min(Math.floor(rawLimit), 500));
    }
    return NextResponse.json({ allotments });
  } catch (err) { return hostelError(err, "hostel/allotments GET"); }
}

// { action: "ALLOT" | "MOVE" | "VACATE", collegeId, studentId, roomId?, bedNo?, reason? }
export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const b = ((await readJsonBody(request)) ?? {}) as { action?: string; collegeId?: string; studentId?: string; roomId?: string; bedNo?: number; reason?: string };
    if (!b.collegeId || !b.studentId) throw new HostelRefused("BAD_INPUT", "Select a student.", 400);
    const now = Date.now();
    if (b.action === "VACATE") {
      await vacateStudent(db, locationId, actor, { collegeId: b.collegeId, studentId: b.studentId, reason: b.reason }, now);
      return NextResponse.json({ ok: true });
    }
    if (b.action !== "ALLOT" && b.action !== "MOVE") throw new HostelRefused("BAD_INPUT", "Select what to do.", 400);
    if (!b.roomId || !b.bedNo) throw new HostelRefused("BAD_INPUT", "Select a room and a bed.", 400);
    const p = { collegeId: b.collegeId, studentId: b.studentId, roomId: b.roomId, bedNo: Number(b.bedNo) };
    if (b.action === "ALLOT") return NextResponse.json({ allotment: await allotStudent(db, locationId, actor, p, now) }, { status: 201 });
    await transferStudent(db, locationId, actor, p, now);
    return NextResponse.json({ ok: true });
  } catch (err) { return hostelError(err, "hostel/allotments POST"); }
}
