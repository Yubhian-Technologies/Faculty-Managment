export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { HostelRefused } from "@/lib/hostel/rules";
import { appointRep, listBlocks, listReps, revokeRep } from "@/lib/hostel/server";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const mine = actor.role === "WARDEN" ? (await listBlocks(db, locationId)).filter((b) => b.wardenUids.includes(actor.uid)).map((b) => b.id) : undefined;
    return NextResponse.json({ reps: await listReps(db, locationId, mine) });
  } catch (err) { return hostelError(err, "hostel/reps GET"); }
}

// { collegeId, studentId } - pick a student who already has a bed in a block you look after.
export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const b = ((await readJsonBody(request)) ?? {}) as { collegeId?: string; studentId?: string };
    if (!b.collegeId || !b.studentId) throw new HostelRefused("BAD_INPUT", "Select a student.", 400);
    await appointRep(db, locationId, actor, { collegeId: b.collegeId, studentId: b.studentId }, Date.now());
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) { return hostelError(err, "hostel/reps POST"); }
}

export async function DELETE(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const b = ((await readJsonBody(request)) ?? {}) as { collegeId?: string; studentId?: string };
    if (!b.collegeId || !b.studentId) throw new HostelRefused("BAD_INPUT", "Select a student.", 400);
    await revokeRep(db, locationId, actor, { collegeId: b.collegeId, studentId: b.studentId });
    return NextResponse.json({ ok: true });
  } catch (err) { return hostelError(err, "hostel/reps DELETE"); }
}
