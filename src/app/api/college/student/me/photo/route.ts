export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";

// A student's profile photo is uploaded and changed by the College Office only (students/[id] PATCH and
// students/photos/upload). A student's own request to change or remove it is refused.
export async function PATCH() {
  try {
    await requireCollegeMember("STUDENT");
    return NextResponse.json({ error: "Your profile photo is managed by the College Office." }, { status: 403 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student/me/photo PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
