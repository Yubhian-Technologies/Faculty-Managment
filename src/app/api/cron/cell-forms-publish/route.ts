export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { sweepAnnouncements } from "@/lib/cells/registrationService";

// Tells the students of a cell event that registration is open, once the form's opening time has come. Whether a form is open
// is read from the clock, so this only sends the notification; it never decides anything.
function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (auth.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= auth.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  try {
    return NextResponse.json(await sweepAnnouncements(getAdminDb()));
  } catch (err) {
    console.error("[cron/cell-forms-publish POST]", err);
    return NextResponse.json({ error: "Unable to complete the registration announcement sweep." }, { status: 500 });
  }
}
