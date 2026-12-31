export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import { ApprovalError } from "@/lib/approvals";
import { actingUser, authenticate, failure } from "@/lib/http/collegeRoute";
import { ANY_PERMISSION_ROLE } from "@/lib/studentPermissions/http";
import { proofObjectFor } from "@/lib/studentPermissions/proofFile";
import { COLLEGE_VIEW_ROLES } from "@/lib/studentPermissions/roles";

const CONTENT_TYPES: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg" };

// GET ?file=<stored link>&request=<id>: the proof file itself, to a signed-in person allowed to see it.
export async function GET(request: Request) {
  try {
    const session = await authenticate(...ANY_PERMISSION_ROLE, ...COLLEGE_VIEW_ROLES);
    const params = new URL(request.url).searchParams;
    const db = getAdminDb();
    const bucket = getAdminStorage().bucket();
    const user = await actingUser(db, session);
    const object = await proofObjectFor(db, user, bucket.name, params.get("file") ?? "", params.get("request") ?? undefined);
    const ext = object.split(".").pop() ?? "";
    const type = CONTENT_TYPES[ext];
    const file = bucket.file(object);
    if (!type || !(await file.exists())[0]) throw new ApprovalError("NOT_FOUND", "File not found. It may have been deleted.", 404);
    const [bytes] = await file.download();
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `inline; filename="proof.${ext}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return failure(err, "college/student-permissions/proof GET");
  }
}
