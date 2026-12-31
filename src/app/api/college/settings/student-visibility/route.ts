export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { VISIBILITY_VERSION, cleanHiddenInput, columnOf, defaultHidden, hiddenKeysOf, storedHidden } from "@/lib/students/visibility";
import { expireVisibilitySetting, visibilityRef, type VisibilitySetting } from "@/lib/students/visibilityServer";

// Student Data Visibility (lib/students/visibility.ts).
// GET -> { mine: hidden field keys of this role (null = nothing saved, or a role that sees all),
//          Principal / VP also: { canEdit, saved, hidden, defaults, updatedByName, updatedAtMs } }
// PUT { hidden: { <column>: field ids } } - Principal (College Admin included) only.

function fail(err: unknown, tag: string) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

export async function GET() {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "HOD");
    const db = getAdminDb();
    // Read the document itself, not the shared copy: the card must show what was just saved.
    const stored = (await visibilityRef(db, session.collegeId).get()).data() as VisibilitySetting | undefined;
    const setting = stored?.hidden ? { ...stored, hidden: storedHidden(stored) } : null;
    const column = columnOf(session.role);
    const mine = setting && column ? [...hiddenKeysOf(setting.hidden[column] ?? [])] : null;
    if (session.role !== "PRINCIPAL" && session.role !== "VICE_PRINCIPAL") return NextResponse.json({ mine });
    return NextResponse.json({
      mine,
      canEdit: session.role === "PRINCIPAL",
      saved: !!setting,
      hidden: setting?.hidden ?? defaultHidden(),
      defaults: defaultHidden(),
      updatedByName: setting?.updatedByName ?? "",
      updatedAtMs: setting?.updatedAtMs ?? null,
    });
  } catch (err) {
    return fail(err, "settings/student-visibility GET");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL");
    if (session.role !== "PRINCIPAL") return NextResponse.json({ error: "Only the Principal can change student data visibility." }, { status: 403 });
    const hidden = cleanHiddenInput(((await readJsonBody(request)) as { hidden?: unknown })?.hidden);
    if (!hidden) return NextResponse.json({ error: "Unable to save student data visibility. Reload the page and try again." }, { status: 400 });

    const db = getAdminDb();
    const ref = visibilityRef(db, session.collegeId);
    const previous = (await ref.get()).data() as VisibilitySetting | undefined;
    const before = previous?.hidden ? storedHidden(previous) : null;
    const updatedByName = ((await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const updatedAtMs = Date.now();
    await ref.set({ hidden, version: VISIBILITY_VERSION, updatedBy: session.uid, updatedByName, updatedAtMs, updatedAt: new Date() });
    await expireVisibilitySetting(session.collegeId);
    await writeAuditLogSafe(db, session.collegeId, {
      action: "STUDENT_DATA_VISIBILITY_CHANGED", performedBy: session.uid, performedByName: updatedByName, targetId: "studentDataVisibility",
      details: { before, after: hidden },
    });
    return NextResponse.json({ saved: true, hidden, updatedByName, updatedAtMs });
  } catch (err) {
    return fail(err, "settings/student-visibility PUT");
  }
}
