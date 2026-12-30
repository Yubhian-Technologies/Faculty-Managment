export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { StudentPostWrite } from "@/lib/records/postWrite";
import { actorOf } from "@/lib/audit/actorOf";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { changesOf, HOSTELLER_LIST_YEARS, planHostellerList } from "@/lib/students/hostellerList";
import { applyHostellerList, HostellerListError, listRuns, loadListStudents, summarise, undoHostellerRun } from "@/lib/students/hostellerListServer";

const MAX_ROLLS = 20000;

function failure(err: unknown) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof HostellerListError) return NextResponse.json({ error: err.message }, { status: err.status });
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error("[students/hosteller-list]", err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

/** Hosteller decides who may hold a gate pass. */
async function afterHostellerWrite(db: FirebaseFirestore.Firestore, collegeId: string) {
  const effects = new StudentPostWrite();
  effects.gatePasses(collegeId, "all");
  await effects.run(db);
}

// College Office > Students > Import > Hosteller List (own college only).
export async function GET() {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE");
    const db = getAdminDb();
    const [students, runs] = await Promise.all([loadListStudents(db, session.collegeId), listRuns(db, session.collegeId)]);
    return NextResponse.json({ groups: summarise(students), runs });
  } catch (err) {
    return failure(err);
  }
}

// action "preview": what would change (writes nothing). "apply": writes it. "undo": puts the last run back.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE");
    const body = (await readJsonBody(request)) as {
      action?: unknown; rolls?: unknown; years?: unknown; courses?: unknown; expected?: { toYes?: unknown; toNo?: unknown }; fileName?: unknown; runId?: unknown;
    };
    const db = getAdminDb();

    if (body.action === "undo") {
      if (typeof body.runId !== "string" || !body.runId) return NextResponse.json({ error: "Select a run to undo." }, { status: 400 });
      const done = await undoHostellerRun(db, session.collegeId, body.runId);
      const actor = await actorOf(db, session.collegeId, session.uid, session.email);
      await writeAuditLogSafe(db, session.collegeId, {
        action: "STUDENT_DETAILS_UPDATED", performedBy: session.uid, performedByName: actor.name, targetId: body.runId,
        details: { via: "Hosteller List (Undo)", fields: ["hosteller"], ...done },
      });
      await afterHostellerWrite(db, session.collegeId); // Hosteller decides who may hold a gate pass
      return NextResponse.json(done);
    }

    const rolls = Array.isArray(body.rolls) ? body.rolls.filter((r): r is string => typeof r === "string" && !!r.trim()).map((r) => r.slice(0, 40)) : [];
    if (rolls.length === 0) return NextResponse.json({ error: "The file has no Regd. Nos." }, { status: 400 });
    if (rolls.length > MAX_ROLLS) return NextResponse.json({ error: `The file has ${rolls.length} rows. At most ${MAX_ROLLS} can be sent.` }, { status: 400 });
    const years = Array.isArray(body.years) ? HOSTELLER_LIST_YEARS.filter((y) => (body.years as unknown[]).includes(y)) : [];
    const courses = Array.isArray(body.courses) ? body.courses.filter((c): c is string => typeof c === "string") : [];
    if (years.length === 0) return NextResponse.json({ error: "Tick at least one year." }, { status: 400 });
    if (courses.length === 0) return NextResponse.json({ error: "Tick at least one course." }, { status: 400 });
    const scope = { years, courses };

    if (body.action !== "apply") {
      return NextResponse.json({ plan: planHostellerList(await loadListStudents(db, session.collegeId), rolls, scope) });
    }

    const actor = await actorOf(db, session.collegeId, session.uid, session.email);
    const fileName = typeof body.fileName === "string" ? body.fileName.slice(0, 200) : "";
    const { runId, plan } = await applyHostellerList(db, session.collegeId, {
      rolls, scope, fileName, actor: { uid: session.uid, name: actor.name },
      expected: { toYes: Number(body.expected?.toYes), toNo: Number(body.expected?.toNo) },
    });
    const changes = changesOf(plan);
    const toYes = changes.filter((c) => c.to).length;
    await writeAuditLogSafe(db, session.collegeId, {
      action: "STUDENT_DETAILS_UPDATED", performedBy: session.uid, performedByName: actor.name, targetId: runId,
      details: { via: "Hosteller List", fields: ["hosteller"], fileName, years, courses, toYes, toNo: changes.length - toYes },
    });
    await afterHostellerWrite(db, session.collegeId); // Hosteller decides who may hold a gate pass
    return NextResponse.json({ runId, updated: changes.length });
  } catch (err) {
    return failure(err);
  }
}
