export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { syncGatePasses } from "@/lib/gatePasses/keepCurrent";
import { istDateKey } from "@/lib/attendance/istTime";
import { recentCalendarYears } from "@/lib/college/holidayYearTable";
import type { SummerHoliday } from "@/types";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d);
}

// One continuous break period per year (doc id = `academicYear`, which holds the calendar year, e.g. "2026"; older
// records "2025-26"), so setting it again for the same year replaces rather than duplicates -
// see SummerHoliday's own doc-comment. Read is open to every role that can
// apply for leave (SummerHolidayBanner.tsx fetches this once for the whole
// dashboard shell), same role list as holidays/route.ts GET.
export async function GET() {
  try {
    const session = await requireCollegeMember(
      "STUDENT", "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
      "COLLEGE_OFFICE", "ACCOUNTS", "FINANCE", "COLLEGE_STAFF",
      "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
      "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT"
    );
    const db = getAdminDb();
    const snap = await db
      .collection("colleges").doc(session.collegeId).collection("summerHolidays")
      .orderBy("fromDate", "desc")
      .get();
    const summerHolidays = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SummerHoliday);
    return NextResponse.json({ summerHolidays });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/summer-holidays GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

// College Office only (not Principal/VP, unlike the single-date Holidays
// list) - sets/updates the one range for a given year.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("ACADEMICS", "COLLEGE_OFFICE");
    const body = (await readJsonBody(request)) as { academicYear?: string; fromDate?: string; toDate?: string };

    const academicYear = body.academicYear?.trim();
    const fromDateStr = body.fromDate?.trim();
    const toDateStr = body.toDate?.trim();

    if (!academicYear || !fromDateStr || !toDateStr || !DATE_RE.test(fromDateStr) || !DATE_RE.test(toDateStr)) {
      return NextResponse.json({ error: "Enter the year, From date and To date." }, { status: 400 });
    }
    if (!recentCalendarYears(istDateKey()).includes(academicYear)) {
      return NextResponse.json({ error: "Select a valid year." }, { status: 400 });
    }
    if (!fromDateStr.startsWith(`${academicYear}-`)) {
      return NextResponse.json({ error: "From date must be in the selected year." }, { status: 400 });
    }
    if (toDateStr < fromDateStr) {
      return NextResponse.json({ error: "To date cannot be before From date" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const userSnap = await collegeRef.collection("users").doc(session.uid).get();
    const userName = (userSnap.data() as { name?: string } | undefined)?.name ?? "";

    const now = new Date();
    const docRef = collegeRef.collection("summerHolidays").doc(academicYear);
    const existing = await docRef.get();
    await docRef.set({
      collegeId: session.collegeId,
      academicYear,
      fromDate: parseDate(fromDateStr),
      toDate: parseDate(toDateStr),
      createdBy: session.uid,
      createdByName: userName,
      updatedAt: now,
      ...(existing.exists ? {} : { createdAt: now }),
    }, { merge: true });

    // One vacation per year: drop one saved for the same year under another id (older "2025-26" records).
    const all = await docRef.parent.get();
    await Promise.all(all.docs
      .filter((d) => d.id !== docRef.id && d.data().fromDate?.toDate().getFullYear() === Number(academicYear))
      .map((d) => d.ref.delete()));

    const today = istDateKey(now);
    if (fromDateStr <= today && today <= toDateStr) await syncGatePasses(db, session.collegeId, () => true); // no classes today = no gate pass to wait for
    return NextResponse.json({ id: academicYear });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/summer-holidays POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
