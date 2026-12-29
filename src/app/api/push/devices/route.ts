export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { ROLE_LEVEL } from "@/types";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { cleanPrefs } from "@/lib/push/groups";
import { pushDevicesApi } from "@/lib/push/devices";

// This person's push devices (phone / computer) and push settings. Everyone who signs in may keep their own; the
// uid always comes from the session.
//   GET                       { prefs, devices: [{ id, platform, addedAt, lastSeenAt }] }
//   POST   { token, platform } this browser's push token (turned on, or refreshed)  -> { deviceId }
//   PUT    { prefs }           the push settings
//   DELETE { token } | { deviceId }  this browser turned off / signed out (or a device removed from the list)

const ANY_ROLE = Object.keys(ROLE_LEVEL);

function failure(err: unknown, tag: string) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && err.message === "UNAUTHORIZED") {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  if (err instanceof Error && err.message.startsWith("INVALID:")) {
    return NextResponse.json({ error: err.message.slice("INVALID:".length) }, { status: 400 });
  }
  console.error(`[push/devices ${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

export async function GET() {
  try {
    const session = await requireRole(...ANY_ROLE);
    return NextResponse.json(await pushDevicesApi(getAdminDb()).read(session.uid));
  } catch (err) {
    return failure(err, "GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireRole(...ANY_ROLE);
    const body = (await readJsonBody(request)) as { token?: unknown; platform?: unknown; app?: unknown };
    const deviceId = await pushDevicesApi(getAdminDb()).register(session.uid, body.token, body.platform, body.app);
    return NextResponse.json({ deviceId });
  } catch (err) {
    return failure(err, "POST");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireRole(...ANY_ROLE);
    const body = (await readJsonBody(request)) as { prefs?: unknown };
    const prefs = cleanPrefs(body.prefs);
    if (!prefs) return NextResponse.json({ error: "Enter quiet hours as HH:MM." }, { status: 400 });
    await pushDevicesApi(getAdminDb()).savePrefs(session.uid, prefs);
    return NextResponse.json({ prefs });
  } catch (err) {
    return failure(err, "PUT");
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireRole(...ANY_ROLE);
    const body = (await readJsonBody(request)) as { token?: unknown; deviceId?: unknown };
    await pushDevicesApi(getAdminDb()).remove(session.uid, body);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err, "DELETE");
  }
}
