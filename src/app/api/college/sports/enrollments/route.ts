export const dynamic = "force-dynamic";

import { compareRollNumbers } from "@/lib/students/listOrder";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { readJsonBody } from "@/lib/http/readJsonBody";
import {
  failSportsApi,
  locationDoc,
  requireAssignedCoachForGame,
  resolveCollegeSummary,
} from "@/lib/sports/server";
import type { Section, SportsEnrollment, SportsSession, StudentRecord } from "@/types";
import { hiddenKeysFor } from "@/lib/students/visibilityServer";

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY");
    const gameId = String(new URL(request.url).searchParams.get("gameId") ?? "").trim();
    if (!gameId) {
      return NextResponse.json({ error: "Game ID is required." }, { status: 400 });
    }
    const authz = await requireAssignedCoachForGame({ session, gameId });
    if (!authz.ok) return authz.response;

    const snap = await locationDoc(authz.db, authz.college.locationId)
      .collection("sportsEnrollments")
      .where("gameId", "==", gameId)
      .where("isActive", "==", true)
      .get();

    const enrollments = snap.docs
      .map((d) => ({ ...(d.data() as SportsEnrollment), id: d.id }))
      .sort((a, b) => compareRollNumbers(a.rollNumber, b.rollNumber));

    // Student Data Visibility is chosen by each student's own college.
    const colleges = [...new Set(enrollments.map((e) => e.collegeId))];
    const hideMobile = new Set((await Promise.all(colleges.map(async (id) => ((await hiddenKeysFor(authz.db, id, session.role))?.has("mobileNo") ? id : null)))).filter(Boolean));

    return NextResponse.json({ enrollments: enrollments.map((e) => (hideMobile.has(e.collegeId) ? { ...e, mobileNo: undefined } : e)) });
  } catch (err) {
    return failSportsApi(err, "college/sports/enrollments GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY");
    const body = (await readJsonBody(request)) as {
      gameId?: string;
      sessionId?: string;
      studentCollegeId?: string;
      studentId?: string;
    };

    const gameId = String(body.gameId ?? "").trim();
    const sessionId = String(body.sessionId ?? "").trim();
    const studentCollegeId = String(body.studentCollegeId ?? "").trim();
    const studentId = String(body.studentId ?? "").trim();

    if (!gameId || !sessionId || !studentCollegeId || !studentId) {
      return NextResponse.json(
        { error: "Game, session, student college, and student ID are required." },
        { status: 400 }
      );
    }

    const authz = await requireAssignedCoachForGame({ session, gameId });
    if (!authz.ok) return authz.response;
    const { db, college, coach, game } = authz;

    if (!game.collegeIds.includes(studentCollegeId)) {
      return NextResponse.json(
        { error: "That student's college does not participate in this game." },
        { status: 400 }
      );
    }

    const loc = locationDoc(db, college.locationId);
    const [sessSnap, studentCollege, studentSnap] = await Promise.all([
      loc.collection("sportsSessions").doc(sessionId).get(),
      resolveCollegeSummary(db, studentCollegeId),
      db.collection("colleges").doc(studentCollegeId).collection("students").doc(studentId).get(),
    ]);

    if (!sessSnap.exists) {
      return NextResponse.json({ error: "Selected session was not found." }, { status: 404 });
    }
    const sportSession = { ...(sessSnap.data() as SportsSession), id: sessSnap.id };
    if (sportSession.gameId !== game.id || !sportSession.isActive) {
      return NextResponse.json({ error: "Selected session is inactive or belongs to another game." }, { status: 400 });
    }
    if (!studentCollege || studentCollege.locationId !== college.locationId) {
      return NextResponse.json({ error: "Student college is not in this location." }, { status: 400 });
    }
    if (!studentSnap.exists) {
      return NextResponse.json({ error: "Student not found." }, { status: 404 });
    }

    const student = studentSnap.data() as StudentRecord;
    if (student.status && student.status !== "REGULAR") {
      return NextResponse.json({ error: "Only regular active students can be enrolled." }, { status: 400 });
    }

    // Resolve section doc ID for accurate Class Teacher / On-Duty linkage later.
    let sectionId = "";
    const secSnap = await db
      .collection("colleges")
      .doc(studentCollegeId)
      .collection("sections")
      .where("department", "==", student.department)
      .where("year", "==", student.year)
      .where("name", "==", student.section)
      .limit(5)
      .get();
    const matchedSection =
      secSnap.docs.find((d) => !student.courseId || (d.data() as Section).courseId === student.courseId) ??
      secSnap.docs[0];
    if (matchedSection) sectionId = matchedSection.id;

    const docId = `${game.id}__${studentCollegeId}__${studentId}`;
    const enrollRef = loc.collection("sportsEnrollments").doc(docId);
    const now = new Date();
    const payload = {
      locationId: college.locationId,
      gameId: game.id,
      gameName: game.name,
      sessionId: sportSession.id,
      sessionName: sportSession.name,
      collegeId: studentCollege.id,
      collegeName: studentCollege.name,
      studentId,
      rollNumber: student.rollNumber,
      studentName: student.name,
      department: student.department,
      year: student.year,
      sectionId,
      sectionName: student.section,
      ...(student.mobileNo ? { mobileNo: student.mobileNo } : {}),
      addedByUid: session.uid,
      addedByName: coach.name,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    await enrollRef.set(payload, { merge: true });
    return NextResponse.json(
      { enrollment: { id: docId, ...payload, createdAt: now.toISOString(), updatedAt: now.toISOString() } },
      { status: 201 }
    );
  } catch (err) {
    return failSportsApi(err, "college/sports/enrollments POST");
  }
}

