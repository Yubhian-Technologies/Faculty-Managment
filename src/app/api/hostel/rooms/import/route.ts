export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { HostelRefused } from "@/lib/hostel/rules";
import { applyRoomImport, checkRoomImport, type RawRoomImportRow } from "@/lib/hostel/bulkImport";

export async function POST(request: Request) {
  try {
    const { db, locationId } = await hostelContext(request, ["ADMINISTRATION", "SUPER_ADMIN"]);
    const body = ((await readJsonBody(request)) ?? {}) as {
      action?: string;
      blockId?: string;
      rows?: RawRoomImportRow[];
    };
    if (!Array.isArray(body.rows) || body.rows.length === 0) {
      throw new HostelRefused("BAD_INPUT", "Upload at least one room row.", 400);
    }
    if (body.action === "check") {
      const results = await checkRoomImport(db, locationId, body.rows, body.blockId);
      return NextResponse.json({ results });
    }
    if (body.action === "apply") {
      const out = await applyRoomImport(db, locationId, body.rows, body.blockId, Date.now());
      return NextResponse.json(out, { status: 201 });
    }
    throw new HostelRefused("BAD_INPUT", "Invalid import action.", 400);
  } catch (err) {
    return hostelError(err, "hostel/rooms/import POST");
  }
}
