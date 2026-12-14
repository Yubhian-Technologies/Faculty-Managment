export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorOf } from "@/lib/audit/actorOf";
import { COUNSELLING_EDITOR_ROLES, denyUnlessTimetableEditor } from "@/lib/counselling/access";
import { addCounsellingPeriod, checkAdd, convertOldCounselling, describePeriods, removeCounsellingPeriod, syncCounsellingSlots } from "@/lib/counselling/server";
import type { DayOfWeek } from "@/types";

const DAYS: DayOfWeek[] = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];

function failure(err: unknown, tag: string) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(tag, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

async function loadSectionFor(sectionId: string, collegeId: string) {
  const db = getAdminDb();
  const snap = await db.collection("colleges").doc(collegeId).collection("sections").doc(sectionId).get();
  return snap.exists ? { db, section: snap.data() as { department: string; courseId: string; year: number } } : null;
}

function readCell(body: { day?: unknown; periodNumber?: unknown }) {
  const day = typeof body.day === "string" ? (body.day.toUpperCase() as DayOfWeek) : null;
  const periodNumber = Number(body.periodNumber);
  if (!day || !DAYS.includes(day) || !Number.isInteger(periodNumber) || periodNumber < 1 || periodNumber > 20) return null;
  return { day, periodNumber };
}

// A section's Counselling periods (timetable editor > Counselling Periods).
//   GET ?sectionId=            the periods, the section's counsellors and who has none yet
//   POST {sectionId, day, periodNumber, dryRun?, confirmPartial?}   add one (dryRun = only the checks)
//   PATCH {sectionId}          bring the slots in line with the students' counsellors now
//   DELETE {sectionId, day, periodNumber}   take one away
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...COUNSELLING_EDITOR_ROLES);
    const sectionId = new URL(request.url).searchParams.get("sectionId")?.trim();
    if (!sectionId) return NextResponse.json({ error: "Select a section." }, { status: 400 });
    const found = await loadSectionFor(sectionId, session.collegeId);
    if (!found) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    const denied = await denyUnlessTimetableEditor(found.db, session, found.section);
    if (denied) return denied;
    return NextResponse.json({ view: await describePeriods(found.db, session.collegeId, sectionId) });
  } catch (err) {
    return failure(err, "[counselling/periods GET]");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...COUNSELLING_EDITOR_ROLES);
    const body = (await readJsonBody(request)) as { sectionId?: string; day?: unknown; periodNumber?: unknown; dryRun?: unknown; confirmPartial?: unknown; action?: unknown };
    const sectionId = body.sectionId?.trim();
    if (!sectionId) return NextResponse.json({ error: "Select a section." }, { status: 400 });
    const found = await loadSectionFor(sectionId, session.collegeId);
    if (!found) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    const denied = await denyUnlessTimetableEditor(found.db, session, found.section);
    if (denied) return denied;

    // Counselling set up the old way (an ordinary subject) -> Counselling periods.
    if (body.action === "convert") {
      const actor = await actorOf(found.db, session.collegeId, session.uid, session.email);
      const out = await convertOldCounselling(found.db, session.collegeId, sectionId, { dryRun: body.dryRun === true, confirmPartial: body.confirmPartial === true, actor: { uid: session.uid, name: actor.name } });
      if (!out.ok) return NextResponse.json({ error: out.message, code: out.code, ...(out.needsConfirm ? { needsConfirm: out.needsConfirm } : {}) }, { status: out.code === "PARTIAL" ? 409 : 400 });
      return NextResponse.json(out);
    }

    const cell = readCell(body);
    if (!cell) return NextResponse.json({ error: "Pick a day and a period." }, { status: 400 });

    if (body.dryRun === true) {
      const { check } = await checkAdd(found.db, session.collegeId, sectionId, cell);
      return NextResponse.json({ check });
    }
    const actor = await actorOf(found.db, session.collegeId, session.uid, session.email);
    const out = await addCounsellingPeriod(found.db, session.collegeId, sectionId, cell, { confirmPartial: body.confirmPartial === true, actor: { uid: session.uid, name: actor.name } });
    if (!out.ok) return NextResponse.json({ error: out.message, code: out.code, ...(out.needsConfirm ? { needsConfirm: out.needsConfirm } : {}) }, { status: out.code === "PARTIAL" ? 409 : 400 });
    return NextResponse.json(out);
  } catch (err) {
    return failure(err, "[counselling/periods POST]");
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireCollegeMember(...COUNSELLING_EDITOR_ROLES);
    const body = (await readJsonBody(request)) as { sectionId?: string };
    const sectionId = body.sectionId?.trim();
    if (!sectionId) return NextResponse.json({ error: "Select a section." }, { status: 400 });
    const found = await loadSectionFor(sectionId, session.collegeId);
    if (!found) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    const denied = await denyUnlessTimetableEditor(found.db, session, found.section);
    if (denied) return denied;
    return NextResponse.json(await syncCounsellingSlots(found.db, session.collegeId, sectionId, { uid: session.uid }));
  } catch (err) {
    return failure(err, "[counselling/periods PATCH]");
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireCollegeMember(...COUNSELLING_EDITOR_ROLES);
    const body = (await readJsonBody(request)) as { sectionId?: string; day?: unknown; periodNumber?: unknown };
    const sectionId = body.sectionId?.trim();
    const cell = readCell(body);
    if (!sectionId || !cell) return NextResponse.json({ error: "Pick a section, a day and a period." }, { status: 400 });
    const found = await loadSectionFor(sectionId, session.collegeId);
    if (!found) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    const denied = await denyUnlessTimetableEditor(found.db, session, found.section);
    if (denied) return denied;
    const actor = await actorOf(found.db, session.collegeId, session.uid, session.email);
    return NextResponse.json(await removeCounsellingPeriod(found.db, session.collegeId, sectionId, cell, { uid: session.uid, name: actor.name }));
  } catch (err) {
    return failure(err, "[counselling/periods DELETE]");
  }
}
