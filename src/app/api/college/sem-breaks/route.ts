export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { recentCalendarYears } from "@/lib/college/holidayYearTable";
import { isDateKey } from "@/lib/college/holidayCalendar";
import type { SemBreak, SemBreakKind } from "@/types";

const KINDS: SemBreakKind[] = ["WINTER", "SUMMER"];

function parseDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d);
}

// Students-only winter/summer semester breaks (doc id = `${academicYear}_${kind}`,
// `academicYear` holds the calendar year, e.g. "2026"; older records "2025-26"), so setting one again replaces it. Faculty keep working - see classDay.ts, the
// only place that reads these to close classes.
export async function GET() {
  try {
    const session = await requireCollegeMember(
      "STUDENT", "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
      "COLLEGE_OFFICE", "ACCOUNTS", "FINANCE", "COLLEGE_STAFF",
      "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
      "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT"
    );
    const db = getAdminDb();
    const snap = await db.collection("colleges").doc(session.collegeId).collection("semBreaks")
      .orderBy("fromDate", "desc").get();
    return NextResponse.json({ semBreaks: snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SemBreak) });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/sem-breaks GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "ACADEMICS");
    const body = (await readJsonBody(request)) as {
      academicYear?: string; kind?: SemBreakKind; fromDate?: string; toDate?: string; hostelersOutingAllowed?: boolean;
    };

    const academicYear = body.academicYear?.trim();
    if (!academicYear || !recentCalendarYears(istDateKey()).includes(academicYear)) {
      return NextResponse.json({ error: "Select a valid year." }, { status: 400 });
    }
    if (!body.kind || !KINDS.includes(body.kind)) {
      return NextResponse.json({ error: "Choose winter or summer sem break" }, { status: 400 });
    }
    if (!isDateKey(body.fromDate) || !isDateKey(body.toDate)) {
      return NextResponse.json({ error: "fromDate and toDate (YYYY-MM-DD) are required" }, { status: 400 });
    }
    if (!body.fromDate.startsWith(`${academicYear}-`)) {
      return NextResponse.json({ error: "From date must be in the selected year." }, { status: 400 });
    }
    if (body.toDate < body.fromDate) {
      return NextResponse.json({ error: "To date cannot be before From date" }, { status: 400 });
    }
    if (body.hostelersOutingAllowed != null && typeof body.hostelersOutingAllowed !== "boolean") {
      return NextResponse.json({ error: "Invalid hostellers outing value" }, { status: 400 });
    }

    const db = getAdminDb();
    const docRef = db.collection("colleges").doc(session.collegeId).collection("semBreaks").doc(`${academicYear}_${body.kind}`);
    const existing = await docRef.get();
    const now = new Date();
    await docRef.set({
      collegeId: session.collegeId,
      academicYear,
      kind: body.kind,
      fromDate: parseDate(body.fromDate),
      toDate: parseDate(body.toDate),
      hostelersOutingAllowed: body.hostelersOutingAllowed ?? false,
      createdBy: session.uid,
      updatedAt: now,
      ...(existing.exists ? {} : { createdAt: now }),
    }, { merge: true });

    // One break of a kind per year: drop one saved for the same year under another id (older "2025-26" records).
    const all = await docRef.parent.get();
    await Promise.all(all.docs
      .filter((d) => d.id !== docRef.id && d.data().kind === body.kind && d.data().fromDate?.toDate().getFullYear() === Number(academicYear))
      .map((d) => d.ref.delete()));

    return NextResponse.json({ id: docRef.id });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/sem-breaks POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
