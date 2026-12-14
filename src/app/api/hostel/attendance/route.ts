export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { getBlockHostelAttendance, markBlockHostelAttendance } from "@/lib/hostel/attendance";
import type { HostelAttendanceStatus } from "@/types/hostel";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const sp = new URL(request.url).searchParams;
    const data = await getBlockHostelAttendance(db, locationId, actor, {
      date: sp.get("date"),
      blockId: sp.get("blockId"),
    });
    return NextResponse.json(data);
  } catch (err) {
    return hostelError(err, "hostel/attendance GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN"]);
    const body = ((await readJsonBody(request)) ?? {}) as {
      date?: string;
      blockId?: string;
      entries?: { collegeId: string; studentId: string; status: HostelAttendanceStatus; note?: string }[];
      onBehalfOfCaretakerId?: string;
    };
    const out = await markBlockHostelAttendance(db, locationId, actor, body, Date.now());
    return NextResponse.json(out);
  } catch (err) {
    return hostelError(err, "hostel/attendance POST");
  }
}
