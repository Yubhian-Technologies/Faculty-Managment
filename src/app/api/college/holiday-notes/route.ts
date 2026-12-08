export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";

const NOTE_MAX = 500;

// The line printed under each year's holiday list ("The above holidays are as per the Govt. of AP G.O.Rt.No. ...").
// One small document per calendar year: colleges/{c}/holidayNotes/{YYYY} { text }. Read by everyone who can see the
// holidays; written by the people who maintain them (same roles as POST /api/college/holidays).
const authError = (err: unknown) =>
  err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT" || err.message === "FORBIDDEN");

export async function GET() {
  try {
    const session = await requireCollegeMember(
      "STUDENT", "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
      "COLLEGE_OFFICE", "ACCOUNTS", "FINANCE", "COLLEGE_STAFF",
      "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
      "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT"
    );
    const snap = await getAdminDb().collection("colleges").doc(session.collegeId).collection("holidayNotes").get();
    const notes: Record<string, string> = {};
    for (const d of snap.docs) {
      const text = d.data().text;
      if (typeof text === "string" && text.trim()) notes[d.id] = text;
    }
    return NextResponse.json({ notes });
  } catch (err) {
    if (authError(err)) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[holiday-notes GET]", err);
    return NextResponse.json({ error: "Unable to load the holiday notes." }, { status: 500 });
  }
}

// Save the note for one year; an empty note removes it (the year then shows no line).
export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "ACADEMICS", "COLLEGE_OFFICE");
    const body = (await readJsonBody(request)) as { year?: unknown; text?: unknown };
    const year = typeof body.year === "string" ? body.year.trim() : "";
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!/^\d{4}$/.test(year)) return NextResponse.json({ error: "Pick a valid year." }, { status: 400 });
    if (text.length > NOTE_MAX) return NextResponse.json({ error: `Keep the note under ${NOTE_MAX} characters.` }, { status: 400 });

    const ref = getAdminDb().collection("colleges").doc(session.collegeId).collection("holidayNotes").doc(year);
    if (!text) await ref.delete();
    else await ref.set({ text, updatedBy: session.uid, updatedAt: FieldValue.serverTimestamp() });
    return NextResponse.json({ year, text });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (authError(err)) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[holiday-notes PUT]", err);
    return NextResponse.json({ error: "Unable to save the note." }, { status: 500 });
  }
}
