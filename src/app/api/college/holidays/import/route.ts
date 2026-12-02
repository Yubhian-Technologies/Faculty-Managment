export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { currentTimetableAcademicYear } from "@/lib/college/academicSession";
import { parseHolidayDate, parseOutingFlag } from "@/lib/college/holidayImportColumns";
import { HOLIDAY_TYPE_LABELS } from "@/types";
import type { HolidayType } from "@/types";

interface ImportRow {
  hostelersOutingAllowed?: string;
  sno?: string;
  occasion?: string;
  date?: string;
  type?: string;
}

// code (NATIONAL) or label (National) accepted, case-insensitive - matches
// what a user is likely to type into the Type column either way.
const TYPE_BY_INPUT = new Map<string, HolidayType>();
for (const code of Object.keys(HOLIDAY_TYPE_LABELS) as HolidayType[]) {
  TYPE_BY_INPUT.set(code.toLowerCase(), code);
  TYPE_BY_INPUT.set(HOLIDAY_TYPE_LABELS[code].toLowerCase(), code);
}

// Bulk alternative to holidays/route.ts POST's one-at-a-time Add Holiday -
// matches the S.No/Occasion/Date/Type CSV template (see
// lib/college/holidayImportColumns.ts). Every row is a regular holiday for
// faculty and students; other kinds are added on the Holidays page.
// Same role gate as the single-add route.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "ACADEMICS", "COLLEGE_OFFICE");
    const body = (await readJsonBody(request)) as { records?: ImportRow[] };
    const records = body.records;

    if (!records || !Array.isArray(records) || records.length === 0) {
      return NextResponse.json({ error: "The file has no records to import." }, { status: 400 });
    }
    if (records.length > 500) {
      return NextResponse.json({ error: "A file can have at most 500 records. Split the file and import each part." }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeId = session.collegeId;
    const now = new Date();

    const failed: { row: number; identifier: string; error: string }[] = [];
    const toCreate: {
      date: Date; name: string; type: HolidayType;
      hostelersOutingAllowed?: boolean; academicYear: string;
    }[] = [];

    for (let i = 0; i < records.length; i++) {
      const row = records[i];
      const rowNum = i + 2; // 1-indexed + header row
      const occasion = row.occasion?.trim() ?? "";
      const identifier = occasion || (row.sno?.trim() ? `row ${row.sno.trim()}` : `row ${rowNum}`);

      if (!occasion) {
        failed.push({ row: rowNum, identifier, error: "Occasion is required" });
        continue;
      }
      const rawDate = row.date?.trim() ?? "";
      const isoDate = parseHolidayDate(rawDate);
      if (!isoDate) {
        failed.push({ row: rowNum, identifier, error: `Date must be a valid date in DD/MM/YYYY format (e.g. 15/08/2026), got "${rawDate}"` });
        continue;
      }
      const date = new Date(isoDate); // UTC midnight, same as the single Add Holiday
      const rawType = row.type?.trim() ?? "";
      const type = rawType ? TYPE_BY_INPUT.get(rawType.toLowerCase()) : "COLLEGE";
      if (!type) {
        failed.push({ row: rowNum, identifier, error: `Type must be National, Regional, College, Restricted, Festival or Public Holiday, got "${rawType}"` });
        continue;
      }
      const outing = parseOutingFlag(row.hostelersOutingAllowed);
      if (outing === null) {
        failed.push({ row: rowNum, identifier, error: `Hostellers Outing must be Yes or No, got "${row.hostelersOutingAllowed?.trim()}"` });
        continue;
      }
      toCreate.push({
        date, name: occasion, type,
        ...(outing !== undefined ? { hostelersOutingAllowed: outing } : {}),
        academicYear: currentTimetableAcademicYear(date),
      });
    }

    const holidaysRef = db.collection("colleges").doc(collegeId).collection("holidays");
    // One batched write per ~450 holidays instead of one round trip per row.
    const writer = new ChunkedBatch(db);
    for (const h of toCreate) {
      writer.set(holidaysRef.doc(), {
        collegeId,
        date: h.date,
        name: h.name,
        type: h.type,
        appliesTo: "BOTH",
        category: "REGULAR",
        ...(h.hostelersOutingAllowed !== undefined ? { hostelersOutingAllowed: h.hostelersOutingAllowed } : {}),
        academicYear: h.academicYear,
        createdAt: now,
      });
    }
    await writer.commit();
    const created = toCreate.length;

    if (created > 0) {
      await writeAuditLogSafe(db, collegeId, { action: "HOLIDAYS_IMPORTED", performedBy: session.uid, details: { created, failed: failed.length } });
    }

    return NextResponse.json({ created, failed }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/holidays/import POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
