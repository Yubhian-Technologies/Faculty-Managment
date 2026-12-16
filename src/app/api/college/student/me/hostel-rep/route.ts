export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { findOwnStudent } from "@/lib/students/ownContext";
import { allotmentId } from "@/lib/hostel/rules";
import { hostelCol, listAllotments, listBlocks, listRooms } from "@/lib/hostel/server";
import { hostelEnabledForCollege } from "@/lib/hostel/enabled";
import { SERVER_ERROR_MESSAGE, UNAUTHORIZED_MESSAGE } from "@/lib/hostel/http";
import type { HostelAllotment } from "@/types/hostel";

// Is the signed-in student a Hostel Representative? If so: their block, and the students of it. From the session only.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    if (!(await hostelEnabledForCollege(db, session.collegeId))) return NextResponse.json({ isRep: false });
    const college = await db.collection("colleges").doc(session.collegeId).get();
    const locationId = (college.data() as { locationId?: string } | undefined)?.locationId;
    if (!locationId) return NextResponse.json({ isRep: false });
    const own = await findOwnStudent(db, session.collegeId, session.uid);
    if (!own.ok) return NextResponse.json({ isRep: false });
    const id = allotmentId(session.collegeId, own.student.id);
    const [rep, mine] = await Promise.all([hostelCol(db, locationId, "hostelReps").doc(id).get(), hostelCol(db, locationId, "hostelAllotments").doc(id).get()]);
    const a = mine.exists ? (mine.data() as HostelAllotment) : null;
    if (!rep.exists || !a || a.status !== "ACTIVE") return NextResponse.json({ isRep: false });
    // ?part=me is the cheap check the menu uses; the full answer also lists the block's students.
    if (new URL(request.url).searchParams.get("part") === "me") return NextResponse.json({ isRep: true });
    const [blocks, rooms, all] = await Promise.all([listBlocks(db, locationId), listRooms(db, locationId, a.blockId), listAllotments(db, locationId, { blockId: a.blockId })]);
    const roomOf = new Map(rooms.map((r) => [r.id, r]));
    return NextResponse.json({
      isRep: true,
      block: blocks.find((b) => b.id === a.blockId)?.name ?? "",
      myRoom: roomOf.get(a.roomId)?.roomNo ?? "",
      students: all.map((x) => ({ name: x.name, regdNo: x.regdNo, room: roomOf.get(x.roomId)?.roomNo ?? "", floor: roomOf.get(x.roomId)?.floor ?? 0, bedNo: x.bedNo })).sort((p, q) => p.room.localeCompare(q.room, undefined, { numeric: true }) || p.bedNo - q.bedNo),
    });
  } catch (err) {
    if (err instanceof Error && ["UNAUTHORIZED", "NO_COLLEGE_CONTEXT"].includes(err.message)) return NextResponse.json({ error: UNAUTHORIZED_MESSAGE }, { status: 401 });
    console.error("[college/student/me/hostel-rep GET]", err);
    return NextResponse.json({ error: SERVER_ERROR_MESSAGE }, { status: 500 });
  }
}
