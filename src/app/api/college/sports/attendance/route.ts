export const dynamic = "force-dynamic";

import { compareRollNumbers } from "@/lib/students/listOrder";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { istDateKey } from "@/lib/attendance/istTime";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { getSportsSessionAttendanceWindow } from "@/lib/sports/logic";
import {
  failSportsApi,
  locationDoc,
  requireAssignedCoachForGame,
} from "@/lib/sports/server";
import type {
  SportsAttendanceEntry,
  SportsAttendanceRecord,
  SportsEnrollment,
  SportsSession,
} from "@/types";

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY");
    const { searchParams } = new URL(request.url);
    const gameId = String(searchParams.get("gameId") ?? "").trim();
    const sessionId = String(searchParams.get("sessionId") ?? "").trim();
    const date = String(searchParams.get("date") ?? "").trim() || istDateKey(new Date());

    if (!gameId || !sessionId) {
      return NextResponse.json({ error: "Game ID and Session ID are required." }, { status: 400 });
    }

    const authz = await requireAssignedCoachForGame({ session, gameId });
    if (!authz.ok) return authz.response;

    const loc = locationDoc(authz.db, authz.college.locationId);
    const docId = `${gameId}__${sessionId}__${date}`;

    const [sessSnap, enrollSnap, attSnap] = await Promise.all([
      loc.collection("sportsSessions").doc(sessionId).get(),
      loc
        .collection("sportsEnrollments")
        .where("gameId", "==", gameId)
        .where("sessionId", "==", sessionId)
        .where("isActive", "==", true)
        .get(),
      loc.collection("sportsAttendance").doc(docId).get(),
    ]);

    if (!sessSnap.exists || (sessSnap.data() as SportsSession).gameId !== gameId) {
      return NextResponse.json({ error: "Session not found for this game." }, { status: 404 });
    }

    const enrollments = enrollSnap.docs
      .map((d) => ({ ...(d.data() as SportsEnrollment), id: d.id }))
      .sort((a, b) => compareRollNumbers(a.rollNumber, b.rollNumber));

    const existing = attSnap.exists
      ? ({ ...(attSnap.data() as SportsAttendanceRecord), id: attSnap.id } as SportsAttendanceRecord)
      : null;

    const savedStatusByEnroll = new Map(existing?.entries?.map((e) => [e.enrollmentId, e.status]) ?? []);

    const entries: SportsAttendanceEntry[] = enrollments.map((e) => ({
      enrollmentId: e.id,
      studentId: e.studentId,
      collegeId: e.collegeId,
      collegeName: e.collegeName,
      rollNumber: e.rollNumber,
      studentName: e.studentName,
      sectionName: `${e.department} Y${e.year}-${e.sectionName}`,
      status: savedStatusByEnroll.get(e.id) ?? "PRESENT",
    }));

    const sportSession = { ...(sessSnap.data() as SportsSession), id: sessSnap.id };
    const attendanceWindow = getSportsSessionAttendanceWindow(sportSession, date);

    return NextResponse.json({
      date,
      session: sportSession,
      record: existing,
      entries,
      attendanceWindow,
    });
  } catch (err) {
    return failSportsApi(err, "college/sports/attendance GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY");
    const body = (await readJsonBody(request)) as {
      gameId?: string;
      sessionId?: string;
      date?: string;
      notes?: string;
      entries?: { enrollmentId: string; status: "PRESENT" | "ABSENT" }[];
    };

    const gameId = String(body.gameId ?? "").trim();
    const sessionId = String(body.sessionId ?? "").trim();
    const date = String(body.date ?? "").trim() || istDateKey(new Date());
    if (!gameId || !sessionId) {
      return NextResponse.json({ error: "Game ID and Session ID are required." }, { status: 400 });
    }

    const authz = await requireAssignedCoachForGame({ session, gameId });
    if (!authz.ok) return authz.response;

    const { db, college, coach, game } = authz;
    const loc = locationDoc(db, college.locationId);

    const [sessSnap, enrollSnap] = await Promise.all([
      loc.collection("sportsSessions").doc(sessionId).get(),
      loc
        .collection("sportsEnrollments")
        .where("gameId", "==", gameId)
        .where("sessionId", "==", sessionId)
        .where("isActive", "==", true)
        .get(),
    ]);

    if (!sessSnap.exists) {
      return NextResponse.json({ error: "Session not found." }, { status: 404 });
    }
    const sportSession = { ...(sessSnap.data() as SportsSession), id: sessSnap.id };
    if (sportSession.gameId !== gameId) {
      return NextResponse.json({ error: "Session does not belong to this game." }, { status: 400 });
    }
    const attendanceWindow = getSportsSessionAttendanceWindow(sportSession, date);
    if (!attendanceWindow.isOpen) {
      return NextResponse.json(
        { error: attendanceWindow.reason || "Attendance window for this session is currently closed." },
        { status: 403 }
      );
    }

    const inputMap = new Map<string, "PRESENT" | "ABSENT">();
    for (const row of Array.isArray(body.entries) ? body.entries : []) {
      if (row.enrollmentId && (row.status === "PRESENT" || row.status === "ABSENT")) {
        inputMap.set(row.enrollmentId, row.status);
      }
    }

    const enrollments = enrollSnap.docs
      .map((d) => ({ ...(d.data() as SportsEnrollment), id: d.id }))
      .sort((a, b) => compareRollNumbers(a.rollNumber, b.rollNumber));

    if (enrollments.length === 0) {
      return NextResponse.json({ error: "No students are assigned to this session yet." }, { status: 400 });
    }

    const entries: SportsAttendanceEntry[] = enrollments.map((e) => ({
      enrollmentId: e.id,
      studentId: e.studentId,
      collegeId: e.collegeId,
      collegeName: e.collegeName,
      rollNumber: e.rollNumber,
      studentName: e.studentName,
      sectionName: `${e.department} Y${e.year}-${e.sectionName}`,
      status: inputMap.get(e.id) ?? "PRESENT",
    }));

    const presentCount = entries.filter((e) => e.status === "PRESENT").length;
    const notes = String(body.notes ?? "").trim();
    const docId = `${gameId}__${sessionId}__${date}`;
    const now = new Date();

    const record: Omit<SportsAttendanceRecord, "updatedAt"> & { updatedAt: Date } = {
      id: docId,
      locationId: college.locationId,
      gameId: game.id,
      gameName: game.name,
      sessionId: sportSession.id,
      sessionName: sportSession.name,
      date,
      markedByUid: session.uid,
      markedByName: coach.name,
      entries,
      presentCount,
      totalStudents: entries.length,
      ...(notes ? { notes } : {}),
      updatedAt: now,
    };

    await loc.collection("sportsAttendance").doc(docId).set(record);
    return NextResponse.json({ record: { ...record, updatedAt: now.toISOString() } });
  } catch (err) {
    return failSportsApi(err, "college/sports/attendance POST");
  }
}

