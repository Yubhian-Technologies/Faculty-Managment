export const dynamic = "force-dynamic";

import { removeAllPasskeys } from "@/lib/attendance/passkeys";
import { postOnlyHolderUids } from "@/lib/roles/leadershipPosts";
import { findUsersSnapshot } from "@/lib/roles/findUsersByRoles";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireManagement } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";

// Top of the facial-attendance reset chain (Faculty <- HOD, HOD/VP <- Principal,
// see /api/college/attendance/face-registration/reset) - lets Management send
// that college's Principal back to "not registered" the same way, clearing
// only the stored embedding on their users/{uid} doc. Resolves "the"
// Principal by role the same way GET .../principal-attendance already does,
// since Management's session isn't scoped to any one college.
// One of requireManagement()'s three deliberate write exceptions - see that
// comment in src/lib/auth/verifySession.ts.
export async function POST(_request: Request, { params }: { params: Promise<{ collegeId: string }> }) {
  try {
    await requireManagement();
    const { collegeId } = await params;

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(collegeId);

    // The Principal, not a Registrar / Vice Chancellor who shares the role.
    const postOnly = await postOnlyHolderUids(db, collegeId);
    const principals = (await findUsersSnapshot(db, collegeId, ["PRINCIPAL"], { exact: true })).docs.filter((d) => !postOnly.has(d.id));
    if (principals.length === 0) {
      return NextResponse.json({ error: "No Principal is currently assigned at this college" }, { status: 404 });
    }

    await principals[0].ref.update({
      faceEmbedding: FieldValue.delete(),
      faceEmbeddingSamples: FieldValue.delete(),
      faceRegisteredAt: FieldValue.delete(),
    });
    // The registered phone (passkey check-in) is reset with the face.
    await removeAllPasskeys(db, collegeId, principals[0].id);

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[management/colleges/principal-attendance/reset POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
