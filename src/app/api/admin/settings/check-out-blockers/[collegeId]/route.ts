export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { cleanSettings } from "@/lib/checkOutBlockers/rules";
import { checkOutBlockersRef, forgetCheckOutBlockerSettings } from "@/lib/checkOutBlockers/settings";

// Super Admin: block check-out while requests wait for the person's own decision, for one college. The kinds of
// request that block, and whether the person may check out anyway with a reason (lib/checkOutBlockers).
type Params = { params: Promise<{ collegeId: string }> };

function failed(err: unknown, label: string) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "FORBIDDEN")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(label, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

async function load(params: Params["params"]) {
  const session = await requireSuperAdmin();
  const { collegeId } = await params;
  const db = getAdminDb();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(collegeId) || !(await db.collection("colleges").doc(collegeId).get()).exists) return { session, collegeId, db, missing: true as const };
  return { session, collegeId, db, missing: false as const };
}

const notFound = () => NextResponse.json({ error: "College not found. It may have been deleted." }, { status: 404 });

export async function GET(_request: Request, { params }: Params) {
  try {
    const { db, collegeId, missing } = await load(params);
    if (missing) return notFound();
    return NextResponse.json({ settings: cleanSettings((await checkOutBlockersRef(db, collegeId).get()).data()) });
  } catch (err) {
    return failed(err, "[admin/settings/check-out-blockers GET]");
  }
}

// PUT { enabled, types: [...], allowOverride } - saved as given (unknown kinds dropped; on with no kind = off).
export async function PUT(request: Request, { params }: Params) {
  try {
    const { db, collegeId, session, missing } = await load(params);
    if (missing) return notFound();
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const settings = cleanSettings(body);
    if (body.enabled === true && settings.types.length === 0) {
      return NextResponse.json({ error: "Select at least one kind of request to block check-out on." }, { status: 400 });
    }
    const actor = ((await db.collection("systemUsers").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    await checkOutBlockersRef(db, collegeId).set({ ...settings, updatedAt: new Date(), updatedBy: session.uid, updatedByName: actor });
    forgetCheckOutBlockerSettings(collegeId);
    await writeAuditLogSafe(db, collegeId, {
      action: "CHECK_OUT_BLOCKERS_SET", performedBy: session.uid, performedByName: actor, targetId: collegeId,
      details: { enabled: settings.enabled, types: settings.types, allowOverride: settings.allowOverride },
    });
    return NextResponse.json({ settings });
  } catch (err) {
    return failed(err, "[admin/settings/check-out-blockers PUT]");
  }
}
