export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { findOwnStudent } from "@/lib/students/ownContext";
import { allotmentId } from "@/lib/hostel/rules";
import { hostelCol, listAllotments, listReps, listRooms } from "@/lib/hostel/server";
import { listStudentAcademicYearDates } from "@/lib/hostel/academicYears";
import { listStudentNotices, listStudentRules } from "@/lib/hostel/communications";
import { listStudentOwnIssues } from "@/lib/hostel/issues";
import { hostelEnabledForCollege } from "@/lib/hostel/enabled";
import { SERVER_ERROR_MESSAGE, UNAUTHORIZED_MESSAGE } from "@/lib/hostel/http";
import type { StudentRecord } from "@/types";
import type { HostelAllotment, HostelBlock, HostelCaretaker, HostelRoom } from "@/types/hostel";

export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    if (!(await hostelEnabledForCollege(db, session.collegeId))) {
      return NextResponse.json({
        enabled: false,
        hosteller: false,
        isRep: false,
        allotment: null,
        blockStats: null,
        roommates: [],
        contacts: { wardens: [], caretakers: [], reps: [] },
        issueSummary: { total: 0, pending: 0, completed: 0 },
        academicDates: [],
        notices: [],
        rules: [],
      });
    }
    const own = await findOwnStudent(db, session.collegeId, session.uid);
    if (!own.ok || own.student.hosteller !== true) {
      return NextResponse.json({
        enabled: true,
        hosteller: false,
        isRep: false,
        allotment: null,
        blockStats: null,
        roommates: [],
        contacts: { wardens: [], caretakers: [], reps: [] },
        issueSummary: { total: 0, pending: 0, completed: 0 },
        academicDates: [],
        notices: [],
        rules: [],
      });
    }

    const college = await db.collection("colleges").doc(session.collegeId).get();
    const locationId = (college.data() as { locationId?: string } | undefined)?.locationId;
    if (!locationId) {
      return NextResponse.json({
        enabled: true,
        hosteller: true,
        isRep: false,
        allotment: null,
        blockStats: null,
        roommates: [],
        contacts: { wardens: [], caretakers: [], reps: [] },
        issueSummary: { total: 0, pending: 0, completed: 0 },
        academicDates: [],
        notices: [],
        rules: [],
      });
    }

    const myAllotId = allotmentId(session.collegeId, own.student.id);
    const [allotSnap, repSnap, ownIssues] = await Promise.all([
      hostelCol(db, locationId, "hostelAllotments").doc(myAllotId).get(),
      hostelCol(db, locationId, "hostelReps").doc(myAllotId).get(),
      listStudentOwnIssues(db, locationId, session.collegeId, own.student.id),
    ]);

    const allot = allotSnap.exists ? (allotSnap.data() as HostelAllotment) : null;
    const activeAllot = allot?.status === "ACTIVE" ? allot : null;
    const blockId = activeAllot?.blockId ?? "";

    const issueSummary = {
      total: ownIssues.length,
      pending: ownIssues.filter((i) => i.status === "PENDING").length,
      completed: ownIssues.filter((i) => i.status === "COMPLETED").length,
    };

    const [
      blockSnap,
      roomSnap,
      blockRoomsList,
      blockAllots,
      blockReps,
      caretakerSnap,
      academicDates,
      notices,
      rules,
    ] = await Promise.all([
      blockId ? hostelCol(db, locationId, "hostelBlocks").doc(blockId).get() : Promise.resolve(null),
      activeAllot?.roomId ? hostelCol(db, locationId, "hostelRooms").doc(activeAllot.roomId).get() : Promise.resolve(null),
      blockId ? listRooms(db, locationId, blockId) : Promise.resolve([] as HostelRoom[]),
      blockId ? listAllotments(db, locationId, { blockId }) : Promise.resolve([] as HostelAllotment[]),
      blockId ? listReps(db, locationId, [blockId]) : Promise.resolve([]),
      blockId
        ? hostelCol(db, locationId, "hostelCaretakers").where("blockId", "==", blockId).get()
        : Promise.resolve(null),
      listStudentAcademicYearDates(db, locationId, session.collegeId, own.student.year, blockId),
      listStudentNotices(db, locationId, blockId),
      listStudentRules(db, locationId, blockId),
    ]);

    const block = blockSnap?.exists ? (blockSnap.data() as HostelBlock) : null;
    const room = roomSnap?.exists ? (roomSnap.data() as HostelRoom) : null;
    const activeBlockRooms = blockRoomsList.filter((r) => r.active);
    const blockTotalBeds = activeBlockRooms.reduce((sum, r) => sum + r.beds, 0);
    const blockAcBeds = activeBlockRooms.reduce((sum, r) => sum + (r.ac ? r.beds : 0), 0);

    const roomAllots = activeAllot?.roomId
      ? blockAllots.filter((a) => a.roomId === activeAllot.roomId)
      : [];

    const wardenUids = block?.wardenUids ?? [];
    const uniqueRoommateCollegeIds = Array.from(new Set(roomAllots.map((a) => a.collegeId)));

    const [wardenSnaps, collegeSnaps, ...roommateStudentGroups] = await Promise.all([
      Promise.all(wardenUids.map((uid) => hostelCol(db, locationId, "locationUsers").doc(uid).get())),
      Promise.all(uniqueRoommateCollegeIds.map((cid) => db.collection("colleges").doc(cid).get())),
      ...uniqueRoommateCollegeIds.map((cid) => {
        const sIds = roomAllots.filter((a) => a.collegeId === cid).map((a) => a.studentId);
        return Promise.all(sIds.map((sid) => db.collection("colleges").doc(cid).collection("students").doc(sid).get()));
      }),
    ]);

    const collegeNames = new Map<string, string>(
      collegeSnaps.map((s) => [s.id, s.exists ? ((s.data() as { name?: string }).name ?? s.id) : s.id]),
    );
    const roommateMap = new Map<string, Partial<StudentRecord>>();
    uniqueRoommateCollegeIds.forEach((cid, gi) => {
      for (const sSnap of roommateStudentGroups[gi]) {
        if (sSnap.exists) roommateMap.set(`${cid}__${sSnap.id}`, sSnap.data() as Partial<StudentRecord>);
      }
    });

    const repSet = new Set(blockReps.map((r) => r.id));

    const roommates = roomAllots
      .map((a) => {
        const stu = roommateMap.get(a.id);
        return {
          bedNo: a.bedNo,
          studentId: a.studentId,
          collegeId: a.collegeId,
          name: stu?.name || a.name,
          regdNo: stu?.rollNumber || a.regdNo || "",
          collegeName: collegeNames.get(a.collegeId) ?? a.collegeId,
          department: stu?.secondaryDepartment || stu?.department || "",
          course: stu?.course ?? "",
          year: typeof stu?.year === "number" ? stu.year : null,
          isSelf: a.id === myAllotId,
          isRep: repSet.has(a.id),
        };
      })
      .sort((a, b) => a.bedNo - b.bedNo);

    const wardens = wardenSnaps
      .filter((s) => s.exists && (s.data() as { isActive?: boolean }).isActive !== false)
      .map((s) => {
        const d = s.data() as { name?: string; mobile?: string; email?: string };
        return { uid: s.id, name: d.name ?? "Warden", mobile: d.mobile ?? "", email: d.email ?? "" };
      });

    const caretakers = (caretakerSnap?.docs ?? [])
      .map((d) => ({ ...(d.data() as HostelCaretaker), id: d.id }))
      .filter((c) => c.active !== false)
      .map((c) => ({ id: c.id, name: c.name, role: c.role, mobile: c.mobile }));

    return NextResponse.json({
      enabled: true,
      hosteller: true,
      isRep: repSnap.exists && Boolean(activeAllot),
      allotment: activeAllot
        ? {
            blockId,
            blockName: block?.name ?? "",
            blockCode: block?.code ?? "",
            gender: block?.gender ?? "",
            area: block?.area ?? "",
            roomId: activeAllot.roomId,
            roomNo: room?.roomNo ?? "",
            floor: room ? room.floor : null,
            ac: room?.ac === true,
            totalBeds: room?.beds ?? roommates.length,
            bedNo: activeAllot.bedNo,
          }
        : null,
      blockStats: block
        ? {
            floors: block.floors,
            rooms: activeBlockRooms.length,
            totalBeds: blockTotalBeds,
            occupiedBeds: blockAllots.length,
            acBeds: blockAcBeds,
            myRoomOccupied: roommates.length,
          }
        : null,
      roommates,
      contacts: {
        wardens,
        caretakers,
        reps: blockReps.map((r) => ({ id: r.id, name: r.name, regdNo: r.regdNo })),
      },
      issueSummary,
      academicDates,
      notices,
      rules,
    });
  } catch (err) {
    if (err instanceof Error && ["UNAUTHORIZED", "NO_COLLEGE_CONTEXT"].includes(err.message)) {
      return NextResponse.json({ error: UNAUTHORIZED_MESSAGE }, { status: 401 });
    }
    console.error("[college/student/me/hostel-portal GET]", err);
    return NextResponse.json({ error: SERVER_ERROR_MESSAGE }, { status: 500 });
  }
}
