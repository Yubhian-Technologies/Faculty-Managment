export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { listHostelAcademicYears, upsertHostelAcademicYear } from "@/lib/hostel/academicYears";
import { listBlocks } from "@/lib/hostel/server";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    let allowedBlockIds: string[] | undefined;
    if (actor.role === "WARDEN") {
      const blocks = await listBlocks(db, locationId);
      allowedBlockIds = blocks.filter((b) => b.wardenUids.includes(actor.uid)).map((b) => b.id);
    }
    const entries = await listHostelAcademicYears(db, locationId, allowedBlockIds);
    return NextResponse.json({ entries });
  } catch (err) {
    return hostelError(err, "hostel/academic-years GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["ADMINISTRATION", "SUPER_ADMIN"]);
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const entry = await upsertHostelAcademicYear(db, locationId, actor, body, Date.now());
    return NextResponse.json({ entry }, { status: 201 });
  } catch (err) {
    return hostelError(err, "hostel/academic-years POST");
  }
}
