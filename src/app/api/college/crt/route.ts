export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorOf } from "@/lib/audit/actorOf";
import { COUNSELLING_EDITOR_ROLES, denyUnlessTimetableEditor } from "@/lib/counselling/access";
import { istDateKey } from "@/lib/attendance/istTime";
import { isReadOnlyFacultyStatus } from "@/lib/auth/readOnlyAccess";
import { addDaysISO, type CrtItem } from "@/lib/crt/rules";
import { addCrtItem, crtAttendanceView, describeCrt, removeCrtItem, resolveMarker, syncCrtSlots } from "@/lib/crt/server";

// CRT (Campus Recruitment Training) overlays on a section's timetable. Same people as the timetable editors.
//   GET ?sectionId=                       the section's CRT periods (with the subject each one overlays)
//   GET ?sectionId=&attendance=1&days=14  (or &from=&to=)  each CRT period in the range: marked or not, by whom, whether the subject took it
//   GET ?sectionId=&people=1              everyone who can handle CRT (faculty + supporting staff with a login), by name
//   POST {sectionId, day, periodNumbers: [..], markers: [{markerType, markerId}, ..] (or one markerType + markerId), countsForSubject?, replacesSubjectLoad?, inTeachingLoad?, fromDate?, toDate?}
//        (the period may be empty - CRT then runs on its own, as a subject called CRT; several faculty may handle one period; inTeachingLoad = show it in the faculty marker's Teaching Assignments)
//   PATCH {sectionId}                     bring the slots in line with the saved periods now
//   DELETE {sectionId, itemId}            remove one
const EDITOR_ROLES = COUNSELLING_EDITOR_ROLES;

function failure(err: unknown, tag: string) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(tag, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

async function authorise(session: { collegeId: string; uid: string; role: string }, sectionId: string | undefined) {
  if (!sectionId) return { response: NextResponse.json({ error: "Select a section." }, { status: 400 }) };
  const db = getAdminDb();
  const snap = await db.collection("colleges").doc(session.collegeId).collection("sections").doc(sectionId).get();
  if (!snap.exists) return { response: NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 }) };
  const denied = await denyUnlessTimetableEditor(db, session, snap.data() as { department: string; courseId: string; year: number });
  return denied ? { response: denied } : { db };
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...EDITOR_ROLES);
    const params = new URL(request.url).searchParams;
    const auth = await authorise(session, params.get("sectionId")?.trim());
    if (auth.response) return auth.response;
    const { db } = auth;
    if (params.get("people") === "1") {
      const q = (params.get("q") ?? "").trim().toLowerCase();
      const col = db.collection("colleges").doc(session.collegeId);
      const [faculty, staff] = await Promise.all([col.collection("facultyMembers").get(), col.collection("supportingStaff").get()]);
      const pick = (docs: typeof faculty.docs, markerType: "FACULTY" | "STAFF") => docs
        .map((d) => ({ d, x: d.data() as { userUid?: string; legalName?: string; displayName?: string; name?: string; status?: string; department?: string; employeeId?: string } }))
        .filter(({ x }) => x.userUid && !isReadOnlyFacultyStatus(x.status))
        .map(({ d, x }) => ({ markerType, markerId: d.id, name: String(x.legalName ?? x.displayName ?? x.name ?? ""), department: x.department ?? "", employeeId: x.employeeId ?? "" }))
        .filter((p) => !q || p.name.toLowerCase().includes(q) || p.employeeId.toLowerCase().includes(q));
      const people = [...pick(faculty.docs, "FACULTY"), ...pick(staff.docs, "STAFF")].sort((a, b) => a.name.localeCompare(b.name));
      return NextResponse.json({ people: people.slice(0, 1000) });
    }
    if (params.get("attendance") === "1") {
      const today = istDateKey();
      const iso = /^\d{4}-\d{2}-\d{2}$/;
      const to = iso.test(params.get("to") ?? "") ? params.get("to")! : today;
      const days = Math.min(62, Math.max(1, Number(params.get("days")) || 14));
      const from = iso.test(params.get("from") ?? "") ? params.get("from")! : addDaysISO(to, -(days - 1));
      const out = await crtAttendanceView(db, session.collegeId, params.get("sectionId")!.trim(), from, to, today);
      return out ? NextResponse.json(out) : NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    }
    return NextResponse.json({ view: await describeCrt(db, session.collegeId, params.get("sectionId")!.trim()) });
  } catch (err) {
    return failure(err, "[crt GET]");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...EDITOR_ROLES);
    const body = (await readJsonBody(request)) as {
      sectionId?: string; day?: unknown; periodNumbers?: unknown; markerType?: unknown; markerId?: unknown; markers?: unknown;
      countsForSubject?: unknown; replacesSubjectLoad?: unknown; replacesInTimetable?: unknown; inTeachingLoad?: unknown; fromDate?: unknown; toDate?: unknown;
    };
    const sectionId = body.sectionId?.trim();
    const auth = await authorise(session, sectionId);
    if (auth.response) return auth.response;
    const { db } = auth;
    const asked = Array.isArray(body.markers) && body.markers.length > 0
      ? (body.markers as { markerType?: unknown; markerId?: unknown }[]).slice(0, 20)
      : [{ markerType: body.markerType, markerId: body.markerId }];
    const markers: Pick<CrtItem, "markerType" | "markerId" | "markerUid" | "markerName">[] = [];
    for (const a of asked) {
      const who = await resolveMarker(db, session.collegeId, a?.markerType, a?.markerId);
      if (!who.ok) return NextResponse.json({ error: who.error }, { status: 400 });
      if (!markers.some((m) => m.markerType === who.marker.markerType && m.markerId === who.marker.markerId)) markers.push(who.marker);
    }
    const actor = await actorOf(db, session.collegeId, session.uid, session.email);
    const out = await addCrtItem(db, session.collegeId, sectionId!, {
      day: typeof body.day === "string" ? body.day.toUpperCase() : "", periodNumbers: Array.isArray(body.periodNumbers) ? body.periodNumbers.map(Number) : [], markers,
      countsForSubject: body.countsForSubject !== false, replacesSubjectLoad: body.replacesSubjectLoad === true, replacesInTimetable: body.replacesInTimetable === true,
      inTeachingLoad: body.inTeachingLoad === true,
      ...(typeof body.fromDate === "string" && body.fromDate ? { fromDate: body.fromDate } : {}),
      ...(typeof body.toDate === "string" && body.toDate ? { toDate: body.toDate } : {}),
    }, { uid: session.uid, name: actor.name });
    if (!out.ok) return NextResponse.json({ error: out.error, code: out.code, issues: out.issues }, { status: out.code === "NOT_FOUND" ? 404 : out.code === "CELL_HAS_CRT" ? 409 : 400 });
    return NextResponse.json(out);
  } catch (err) {
    return failure(err, "[crt POST]");
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireCollegeMember(...EDITOR_ROLES);
    const body = (await readJsonBody(request)) as { sectionId?: string };
    const sectionId = body.sectionId?.trim();
    const auth = await authorise(session, sectionId);
    if (auth.response) return auth.response;
    return NextResponse.json(await syncCrtSlots(auth.db, session.collegeId, sectionId!, { uid: session.uid }));
  } catch (err) {
    return failure(err, "[crt PATCH]");
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireCollegeMember(...EDITOR_ROLES);
    const body = (await readJsonBody(request)) as { sectionId?: string; itemId?: string };
    const sectionId = body.sectionId?.trim();
    if (!body.itemId) return NextResponse.json({ error: "Select the CRT period to remove." }, { status: 400 });
    const auth = await authorise(session, sectionId);
    if (auth.response) return auth.response;
    const actor = await actorOf(auth.db, session.collegeId, session.uid, session.email);
    const out = await removeCrtItem(auth.db, session.collegeId, sectionId!, body.itemId, { uid: session.uid, name: actor.name });
    return out.ok ? NextResponse.json(out) : NextResponse.json({ error: out.error }, { status: 404 });
  } catch (err) {
    return failure(err, "[crt DELETE]");
  }
}
