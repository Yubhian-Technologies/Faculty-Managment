export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { HostelRefused } from "@/lib/hostel/rules";
import { applyAllotmentImport, checkAllotmentImport, type RawAllotmentImportRow } from "@/lib/hostel/bulkImport";

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const body = ((await readJsonBody(request)) ?? {}) as {
      action?: string;
      collegeId?: string;
      rows?: RawAllotmentImportRow[];
    };
    if (!Array.isArray(body.rows) || body.rows.length === 0) {
      throw new HostelRefused("BAD_INPUT", "Upload at least one allotment row.", 400);
    }
    if (body.action === "check") {
      const results = await checkAllotmentImport(db, locationId, actor, body.rows, body.collegeId);
      return NextResponse.json({ results });
    }
    if (body.action === "apply") {
      const out = await applyAllotmentImport(db, locationId, actor, body.rows, body.collegeId, Date.now());
      return NextResponse.json(out, { status: 201 });
    }
    throw new HostelRefused("BAD_INPUT", "Invalid import action.", 400);
  } catch (err) {
    return hostelError(err, "hostel/allotments/import POST");
  }
}
