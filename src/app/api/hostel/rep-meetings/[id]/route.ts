export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { deleteRepMeeting, updateRepMeetingDetails, updateRepMeetingMinutes } from "@/lib/hostel/meetings";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN", "DEPUTY_CHIEF_WARDEN"]);
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const isDetailsEdit = body.editType === "details"
      || ("title" in body && "date" in body && !("meetingNotes" in body) && !("attendedRepIds" in body));
    const meeting = isDetailsEdit
      ? await updateRepMeetingDetails(db, locationId, actor, id, body, Date.now())
      : await updateRepMeetingMinutes(db, locationId, actor, id, body, Date.now());
    return NextResponse.json({ meeting });
  } catch (err) {
    return hostelError(err, "hostel/rep-meetings/[id] PATCH");
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN", "DEPUTY_CHIEF_WARDEN"]);
    const { id } = await params;
    await deleteRepMeeting(db, locationId, actor, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return hostelError(err, "hostel/rep-meetings/[id] DELETE");
  }
}
