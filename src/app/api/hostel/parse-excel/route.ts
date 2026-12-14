export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { HostelRefused } from "@/lib/hostel/rules";
import { MAX_EXCEL_BYTES, loadWorkbook, readSheet } from "@/lib/excel/readWorkbook";

/**
 * Parses an uploaded .xlsx file's first sheet into string rows with real 1-based row numbers.
 * Location-scoped counterpart to /api/college/parse-excel for hostel staff.
 */
export async function POST(request: Request) {
  try {
    await hostelContext(request);
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw new HostelRefused("BAD_INPUT", "No file uploaded.", 400);
    }
    if (file.size > MAX_EXCEL_BYTES) {
      throw new HostelRefused("BAD_INPUT", "File too large (max 10MB).", 400);
    }
    const workbook = await loadWorkbook(await file.arrayBuffer());
    const sheet = workbook.worksheets[0];
    if (!sheet) return NextResponse.json({ rows: [], rowNumbers: [] });
    return NextResponse.json(readSheet(sheet));
  } catch (err) {
    if (err instanceof HostelRefused) return hostelError(err, "hostel/parse-excel POST");
    if (err instanceof Error && ["UNAUTHORIZED", "NO_COLLEGE_CONTEXT", "NO_LOCATION_CONTEXT"].includes(err.message)) {
      return hostelError(err, "hostel/parse-excel POST");
    }
    console.error("[hostel/parse-excel POST]", err);
    return NextResponse.json({ error: "Unable to parse the Excel file. Ensure it is a valid, uncorrupted .xlsx file." }, { status: 400 });
  }
}
