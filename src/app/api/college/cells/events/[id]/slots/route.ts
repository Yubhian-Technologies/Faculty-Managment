export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { ApprovalError } from "@/lib/approvals";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure, readJson } from "@/lib/http/collegeRoute";
import { assignSlot, saveSlots } from "@/lib/cells/registrationService";

type Ctx = { params: Promise<{ id: string }> };

// Slotted events. PATCH {action: "SAVE", slots: [{id, name, startAt, endAt}]} saves the slot list; PATCH {action: "ASSIGN", slotId | null,
// studentIds} puts registered students into a slot (null = out of any slot). For the coordinators who mark the event's attendance (a
// department's coordinator divides only their department's students) and the Faculty Head.
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    const { id } = await params;
    const body = (await readJson(request)) as { action?: unknown; slots?: unknown; slotId?: unknown; studentIds?: unknown };
    const user = await actingUser(db, session);
    if (body.action === "SAVE") return NextResponse.json({ slots: await saveSlots(db, user, id, body.slots) });
    if (body.action === "ASSIGN") {
      if (body.slotId !== null && typeof body.slotId !== "string") throw new ApprovalError("INVALID", "Choose a slot.", 400);
      if (!Array.isArray(body.studentIds) || body.studentIds.some((x) => typeof x !== "string")) throw new ApprovalError("INVALID", "Select the students.", 400);
      return NextResponse.json({ ok: true, ...(await assignSlot(db, user, id, body.slotId as string | null, body.studentIds as string[])) });
    }
    throw new ApprovalError("INVALID", "Choose what to do.", 400);
  } catch (err) {
    return failure(err, "college/cells/events/[id]/slots PATCH");
  }
}
