export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { HOSTEL_HEAD_ROLES, hostelContext, hostelError } from "@/lib/hostel/http";
import { HostelRefused } from "@/lib/hostel/rules";
import { hostelCol } from "@/lib/hostel/server";
import { setWardenBlocks } from "@/lib/hostel/wardens";

type Ctx = { params: Promise<{ uid: string }> };

// { blockIds?: string[], isActive?: boolean } - change the blocks a Warden looks after, or switch the login off / on.
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { db, locationId } = await hostelContext(request, HOSTEL_HEAD_ROLES);
    const { uid } = await params;
    const ref = hostelCol(db, locationId, "locationUsers").doc(uid);
    const snap = await ref.get();
    if (!snap.exists || (snap.data() as { role?: string }).role !== "WARDEN") throw new HostelRefused("NOT_FOUND", "Warden not found. It may have been deleted.", 404);
    const b = ((await readJsonBody(request)) ?? {}) as { blockIds?: unknown; isActive?: unknown };
    const now = Date.now();
    if (typeof b.isActive === "boolean") {
      await ref.update({ isActive: b.isActive, updatedAt: new Date(now) });
      if (!b.isActive) await setWardenBlocks(db, locationId, uid, [], now);
    }
    if (Array.isArray(b.blockIds)) await setWardenBlocks(db, locationId, uid, b.blockIds.map(String), now);
    return NextResponse.json({ ok: true });
  } catch (err) { return hostelError(err, "hostel/wardens/[uid] PATCH"); }
}
