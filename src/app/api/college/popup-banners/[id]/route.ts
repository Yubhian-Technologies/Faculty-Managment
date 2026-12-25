export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { popupBannersRef } from "@/lib/popupBanners/server";

type Ctx = { params: Promise<{ id: string }> };
const NOT_FOUND = "Banner not found. It may have been deleted.";

function failure(err: unknown, tag: string) {
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(tag, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

// Turn a banner on or off.
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "PRINCIPAL", "SUPER_ADMIN");
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as { active?: unknown } | null;
    if (typeof body?.active !== "boolean") return NextResponse.json({ error: "Choose on or off." }, { status: 400 });

    const db = getAdminDb();
    const ref = popupBannersRef(db, session.collegeId).doc(id);
    if (!(await ref.get()).exists) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    await ref.update({ active: body.active });
    await writeAuditLogSafe(db, session.collegeId, {
      action: "POPUP_BANNER_SWITCHED", performedBy: session.uid, targetId: id, details: { active: body.active },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err, "[college/popup-banners PATCH]");
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "PRINCIPAL", "SUPER_ADMIN");
    const { id } = await params;
    const db = getAdminDb();
    const ref = popupBannersRef(db, session.collegeId).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    await ref.delete();
    const path = String(snap.get("path") ?? "");
    if (path) await getAdminStorage().bucket().file(path).delete({ ignoreNotFound: true }).catch((e) => console.error("[popup-banners] image not removed", e));
    await writeAuditLogSafe(db, session.collegeId, {
      action: "POPUP_BANNER_DELETED", performedBy: session.uid, targetId: id, details: { title: snap.get("title") },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err, "[college/popup-banners DELETE]");
  }
}
