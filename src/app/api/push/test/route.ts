export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { ROLE_LEVEL } from "@/types";
import { forgetPushDevices, sendPush } from "@/lib/push/send";

// POST - a test notification to the signed-in person's OWN devices (Bell > Settings > Send Test Notification), sent
// now, whatever their groups / quiet hours say. Nothing is stored in the bell. -> { sent } (0 = no device turned on).
export async function POST() {
  try {
    const session = await requireRole(...Object.keys(ROLE_LEVEL));
    const db = getAdminDb();
    forgetPushDevices(session.uid);
    const sent = await sendPush(db, [{
      uid: session.uid, collegeId: session.collegeId ?? "", type: "PUSH_TEST", tag: `push-test-${Date.now()}`,
      title: "Test Notification", message: "Notifications work on this device. Tap to open Vishnu People.", link: "/",
    }], { force: true });
    return NextResponse.json({ sent });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[push/test POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
