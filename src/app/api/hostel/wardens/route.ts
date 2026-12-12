export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { HOSTEL_HEAD_ROLES, hostelContext, hostelError } from "@/lib/hostel/http";
import { createWarden, listWardens, setWardenBlocks } from "@/lib/hostel/wardens";

export async function GET(request: Request) {
  try {
    const { db, locationId } = await hostelContext(request, HOSTEL_HEAD_ROLES);
    return NextResponse.json({ wardens: await listWardens(db, locationId) });
  } catch (err) { return hostelError(err, "hostel/wardens GET"); }
}

// { name, mobile, email, password, blockIds? } - the Deputy Chief Warden (or Administration) creates a Warden.
export async function POST(request: Request) {
  try {
    const { db, locationId } = await hostelContext(request, HOSTEL_HEAD_ROLES);
    const b = ((await readJsonBody(request)) ?? {}) as { name?: string; mobile?: string; email?: string; password?: string; blockIds?: string[] };
    const uid = await createWarden(db, locationId, { name: String(b.name ?? ""), mobile: String(b.mobile ?? ""), email: String(b.email ?? ""), password: String(b.password ?? "") }, new Date());
    if (Array.isArray(b.blockIds) && b.blockIds.length > 0) await setWardenBlocks(db, locationId, uid, b.blockIds.map(String), Date.now());
    return NextResponse.json({ uid }, { status: 201 });
  } catch (err) {
    if (err && typeof err === "object" && (err as { code?: string }).code === "auth/email-already-exists") {
      return NextResponse.json({ error: "An account with this email address already exists." }, { status: 409 });
    }
    return hostelError(err, "hostel/wardens POST");
  }
}
