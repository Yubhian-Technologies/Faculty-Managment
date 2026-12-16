export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { failSportsApi, forbidUnlessCollegeAdmin, locationDoc, resolveCollegeSummary } from "@/lib/sports/server";
import type { SpecialFacultyMember, SportsCoachAssignment, SportsGame } from "@/types";

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN");
    const forbidden = forbidUnlessCollegeAdmin(session);
    if (forbidden) return forbidden;

    const body = (await readJsonBody(request)) as { gameId?: string; facultyId?: string };
    const gameId = String(body.gameId ?? "").trim();
    const facultyId = String(body.facultyId ?? "").trim();
    if (!gameId || !facultyId) {
      return NextResponse.json({ error: "Game and faculty member are required." }, { status: 400 });
    }

    const db = getAdminDb();
    const college = await resolveCollegeSummary(db, session.collegeId);
    if (!college || !college.locationId) {
      return NextResponse.json({ error: "College is not mapped to a location." }, { status: 400 });
    }

    const [gameSnap, facultySnap] = await Promise.all([
      locationDoc(db, college.locationId).collection("sportsGames").doc(gameId).get(),
      db.collection("colleges").doc(college.id).collection("specialFaculty").doc(facultyId).get(),
    ]);

    if (!gameSnap.exists) {
      return NextResponse.json({ error: "Game not found in your location." }, { status: 404 });
    }
    const game = { ...(gameSnap.data() as SportsGame), id: gameSnap.id };
    if (!game.isActive || !Array.isArray(game.collegeIds) || !game.collegeIds.includes(college.id)) {
      return NextResponse.json({ error: "This game is not active for your college." }, { status: 400 });
    }

    if (!facultySnap.exists) {
      return NextResponse.json({ error: "Special faculty member not found." }, { status: 404 });
    }
    const faculty = { ...(facultySnap.data() as SpecialFacultyMember), id: facultySnap.id };
    if (faculty.status !== "ACTIVE" || !faculty.userUid) {
      return NextResponse.json({ error: "Only active special faculty members can be assigned as coaches." }, { status: 400 });
    }

    const docId = `${game.id}__${college.id}__${faculty.id}`;
    const assignRef = locationDoc(db, college.locationId).collection("sportsCoachAssignments").doc(docId);
    const now = new Date();
    const assignment: Omit<SportsCoachAssignment, "assignedAt"> & { assignedAt: Date } = {
      id: docId,
      locationId: college.locationId,
      gameId: game.id,
      gameName: game.name,
      collegeId: college.id,
      collegeName: college.name,
      facultyId: faculty.id,
      userUid: faculty.userUid,
      facultyName: faculty.name,
      departmentId: faculty.departmentId,
      departmentName: faculty.departmentName,
      assignedByUid: session.uid,
      assignedAt: now,
    };

    await assignRef.set(assignment);
    return NextResponse.json({ assignment: { ...assignment, assignedAt: now.toISOString() } }, { status: 201 });
  } catch (err) {
    return failSportsApi(err, "college/special-faculty/games/assign POST");
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN");
    const forbidden = forbidUnlessCollegeAdmin(session);
    if (forbidden) return forbidden;

    const body = (await readJsonBody(request)) as { gameId?: string; facultyId?: string; id?: string };
    const db = getAdminDb();
    const college = await resolveCollegeSummary(db, session.collegeId);
    if (!college || !college.locationId) {
      return NextResponse.json({ error: "College is not mapped to a location." }, { status: 400 });
    }

    const docId = String(body.id ?? "").trim() || `${String(body.gameId ?? "").trim()}__${college.id}__${String(body.facultyId ?? "").trim()}`;
    if (!docId || docId.startsWith("__") || docId.endsWith("__")) {
      return NextResponse.json({ error: "Assignment ID or Game + Faculty ID is required." }, { status: 400 });
    }
    const ref = locationDoc(db, college.locationId).collection("sportsCoachAssignments").doc(docId);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Coach assignment not found." }, { status: 404 });
    }
    const existing = snap.data() as SportsCoachAssignment;
    if (existing.collegeId !== college.id) {
      return NextResponse.json({ error: "Cannot remove a coach assignment from another college." }, { status: 403 });
    }

    await ref.delete();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failSportsApi(err, "college/special-faculty/games/assign DELETE");
  }
}

