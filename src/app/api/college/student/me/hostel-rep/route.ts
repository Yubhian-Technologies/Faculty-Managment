export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { findOwnStudent } from "@/lib/students/ownContext";
import { allotmentId } from "@/lib/hostel/rules";
import { hostelCol, listAllotments, listBlocks, listReps, listRooms } from "@/lib/hostel/server";
import { listStudentRepMeetings } from "@/lib/hostel/meetings";
import { listRepBlockIssues } from "@/lib/hostel/issues";
import { hostelEnabledForCollege } from "@/lib/hostel/enabled";
import { SERVER_ERROR_MESSAGE, UNAUTHORIZED_MESSAGE } from "@/lib/hostel/http";
import type { StudentRecord } from "@/types";
import type { HostelAllotment, HostelCaretaker } from "@/types/hostel";

// Is the signed-in student a Hostel Representative? If so: block info, contacts, enriched residents, meetings, and block issues.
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
    const [rep, mine] = await Promise.all([
      hostelCol(db, locationId, "hostelReps").doc(id).get(),
      hostelCol(db, locationId, "hostelAllotments").doc(id).get(),
    ]);
    const a = mine.exists ? (mine.data() as HostelAllotment) : null;
    if (!rep.exists || !a || a.status !== "ACTIVE") return NextResponse.json({ isRep: false });
    // ?part=me is the cheap check the menu uses; the full answer powers the HR dashboard.
    if (new URL(request.url).searchParams.get("part") === "me") return NextResponse.json({ isRep: true });

    const [blocks, rooms, all, meetings, blockReps, caretakerSnap, blockIssues] = await Promise.all([
      listBlocks(db, locationId),
      listRooms(db, locationId, a.blockId),
      listAllotments(db, locationId, { blockId: a.blockId }),
      listStudentRepMeetings(db, locationId, a.blockId, id),
      listReps(db, locationId, [a.blockId]),
      hostelCol(db, locationId, "hostelCaretakers").where("blockId", "==", a.blockId).get(),
      listRepBlockIssues(db, locationId, a.blockId),
    ]);

    const currentBlock = blocks.find((b) => b.id === a.blockId);
    const wardenUids = currentBlock?.wardenUids ?? [];
    const uniqueCollegeIds = Array.from(new Set(all.map((x) => x.collegeId)));

    const [wardenSnaps, collegeSnaps, ...studentSnapGroups] = await Promise.all([
      Promise.all(wardenUids.map((uid) => hostelCol(db, locationId, "locationUsers").doc(uid).get())),
      Promise.all(uniqueCollegeIds.map((cid) => db.collection("colleges").doc(cid).get())),
      ...uniqueCollegeIds.map((cid) => {
        const sIds = all.filter((x) => x.collegeId === cid).map((x) => x.studentId);
        return Promise.all(sIds.map((sid) => db.collection("colleges").doc(cid).collection("students").doc(sid).get()));
      }),
    ]);

    const collegeNames = new Map<string, string>(
      collegeSnaps.map((s) => [s.id, s.exists ? ((s.data() as { name?: string }).name ?? s.id) : s.id]),
    );
    const studentMap = new Map<string, Partial<StudentRecord>>();
    uniqueCollegeIds.forEach((cid, gi) => {
      for (const sSnap of studentSnapGroups[gi]) {
        if (sSnap.exists) studentMap.set(`${cid}__${sSnap.id}`, sSnap.data() as Partial<StudentRecord>);
      }
    });

    const repSet = new Set(blockReps.map((r) => r.id));
    const roomOf = new Map(rooms.map((r) => [r.id, r]));
    const activeRooms = rooms.filter((r) => r.active);
    const totalBeds = activeRooms.reduce((sum, r) => sum + r.beds, 0);

    const wardens = wardenSnaps
      .filter((s) => s.exists && (s.data() as { isActive?: boolean }).isActive !== false)
      .map((s) => {
        const d = s.data() as { name?: string; mobile?: string; email?: string };
        return { uid: s.id, name: d.name ?? "Warden", mobile: d.mobile ?? "", email: d.email ?? "" };
      });

    const caretakers = caretakerSnap.docs
      .map((d) => ({ ...(d.data() as HostelCaretaker), id: d.id }))
      .filter((c) => c.active !== false)
      .map((c) => ({ id: c.id, name: c.name, role: c.role, mobile: c.mobile }));

    const students = all
      .map((x) => {
        const stu = studentMap.get(x.id);
        const rm = roomOf.get(x.roomId);
        return {
          studentId: x.studentId,
          name: stu?.name || x.name,
          regdNo: stu?.rollNumber || x.regdNo || "",
          collegeName: collegeNames.get(x.collegeId) ?? x.collegeId,
          department: stu?.secondaryDepartment || stu?.department || "",
          course: stu?.course ?? "",
          year: typeof stu?.year === "number" ? stu.year : null,
          room: rm?.roomNo ?? "",
          floor: rm?.floor ?? 0,
          bedNo: x.bedNo,
          ac: rm?.ac === true,
          isRep: repSet.has(x.id),
        };
      })
      .sort((p, q) => p.room.localeCompare(q.room, undefined, { numeric: true }) || p.bedNo - q.bedNo);

    return NextResponse.json({
      isRep: true,
      repId: id,
      block: currentBlock?.name ?? "",
      myRoom: roomOf.get(a.roomId)?.roomNo ?? "",
      blockInfo: currentBlock
        ? {
            id: currentBlock.id,
            name: currentBlock.name,
            code: currentBlock.code,
            gender: currentBlock.gender,
            area: currentBlock.area ?? "",
            floors: currentBlock.floors,
            rooms: activeRooms.length,
            totalBeds,
            occupiedBeds: all.length,
          }
        : null,
      contacts: {
        wardens,
        caretakers,
        reps: blockReps.map((r) => {
          const stu = studentMap.get(r.id);
          return { id: r.id, name: stu?.name || r.name, regdNo: stu?.rollNumber || r.regdNo || "" };
        }),
      },
      students,
      meetings,
      blockIssues,
    });
  } catch (err) {
    if (err instanceof Error && ["UNAUTHORIZED", "NO_COLLEGE_CONTEXT"].includes(err.message)) {
      return NextResponse.json({ error: UNAUTHORIZED_MESSAGE }, { status: 401 });
    }
    console.error("[college/student/me/hostel-rep GET]", err);
    return NextResponse.json({ error: SERVER_ERROR_MESSAGE }, { status: 500 });
  }
}
