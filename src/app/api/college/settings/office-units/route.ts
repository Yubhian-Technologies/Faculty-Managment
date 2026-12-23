export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { builtInOfficeUnits, cleanOfficeUnits } from "@/lib/attendance/officeUnits";
import { loadOfficeUnits, officeUnitsRef } from "@/lib/attendance/officeUnitsServer";

// Settings > Office Units: the college's own office sections (IQAC, Accounts ...) that non-technical supporting staff
// belong to instead of an academic department. They appear in the Department list when staff are added or edited.
// The built-in units (College Office, Exam Cell, Library, Training & Placement) are always there and are not stored.
//   GET  - everyone who adds staff (the list for the dropdown)
//   PUT  - Principal / Vice Principal / College Office: { units: string[] } replaces the college's own list. A unit that
//          still has staff can't be removed (move them first), so nobody is left in a unit that no longer exists.
const READERS = ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "HOD", "LIBRARY"] as const;
const EDITORS = ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE"] as const;

const authError = (err: unknown) =>
  err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")
    ? NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 })
    : null;

export async function GET() {
  try {
    const session = await requireCollegeMember(...READERS);
    const db = getAdminDb();
    const [units, snap] = await Promise.all([loadOfficeUnits(db, session.collegeId), officeUnitsRef(db, session.collegeId).get()]);
    const d = snap.exists ? (snap.data() as { updatedAt?: { toDate?: () => Date }; updatedByName?: string }) : null;
    return NextResponse.json({
      units, builtIn: builtInOfficeUnits(),
      updatedAt: d?.updatedAt?.toDate?.()?.toISOString() ?? null, updatedByName: d?.updatedByName ?? null,
    });
  } catch (err) {
    const a = authError(err);
    if (a) return a;
    console.error("[college/settings/office-units GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember(...EDITORS);
    const body = (await readJsonBody(request)) as { units?: unknown };
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);

    const deptSnap = await college.collection("departments").get();
    const deptNames = deptSnap.docs.map((d) => String(d.get("name") ?? "")).filter(Boolean);
    const cleaned = cleanOfficeUnits(body.units, deptNames);
    if (!cleaned.ok) return NextResponse.json({ error: cleaned.error }, { status: 400 });

    const before = await loadOfficeUnits(db, session.collegeId);
    const kept = new Set(cleaned.units.map((u) => u.toLowerCase()));
    const removed = before.filter((u) => !kept.has(u.toLowerCase()));
    for (const name of removed) {
      const inUnit = await college.collection("supportingStaff").where("department", "==", name).count().get();
      const n = inUnit.data().count;
      if (n > 0) {
        return NextResponse.json({ error: `"${name}" still has ${n} staff member${n === 1 ? "" : "s"}. Move them to another unit or department first, then remove it.` }, { status: 409 });
      }
    }

    await officeUnitsRef(db, session.collegeId).set({ units: cleaned.units, updatedAt: new Date(), updatedBy: session.uid, updatedByName: session.email ?? "" });
    await writeAuditLogSafe(db, session.collegeId, {
      action: "OFFICE_UNITS_CHANGED", performedBy: session.uid, performedByName: session.email,
      details: { from: before, to: cleaned.units },
    });
    return NextResponse.json({ units: cleaned.units, builtIn: builtInOfficeUnits() });
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    const a = authError(err);
    if (a) return a;
    console.error("[college/settings/office-units PUT]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
