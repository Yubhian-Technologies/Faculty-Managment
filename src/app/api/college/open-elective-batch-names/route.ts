export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody, badBodyResponse } from "@/lib/http/readJsonBody";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { cleanTerm } from "@/lib/openElectives/enrollmentRules";
import { enrollAuthority } from "@/lib/openElectives/enrollAuthority";
import { cleanBatchName, hasBatchName } from "@/lib/openElectives/batchNames";
import { electiveAssignments, inAcademicYear } from "@/lib/openElectives/batchRoster";

// The batches the HOD / Timetable Incharge has made for ONE elective subject in one term (e.g. "B1", "B2"), kept even
// while empty so students can be moved into them from the subject's page. Students carry the name as `electiveBatch`.
const col = (db: FirebaseFirestore.Firestore, collegeId: string, name: string) => db.collection("colleges").doc(collegeId).collection(name);
const docId = (groupId: string, subjectId: string, academicYear: string, semester: number) => `${groupId}__${subjectId}__${academicYear}__s${semester}`;

async function context(request: Request, params: { groupId: string; subjectId: string; semester: unknown }) {
  const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
  const db = getAdminDb();
  const term = cleanTerm(await resolveCollegeAcademicYear(db, session.collegeId), params.semester);
  if (!term.ok) return { error: NextResponse.json({ error: term.error }, { status: 400 }) };
  if (!params.groupId || !params.subjectId) return { error: NextResponse.json({ error: "Select an elective subject." }, { status: 400 }) };
  const auth = await enrollAuthority(db, session.collegeId, session.uid, session.role);
  if (!auth.any) return { error: NextResponse.json({ error: "You do not have access to manage elective batches." }, { status: 403 }) };
  const group = await col(db, session.collegeId, "openElectiveGroups").doc(params.groupId).get();
  if (!group.exists || !((group.data()?.subjectIds ?? []) as string[]).includes(params.subjectId)) {
    return { error: NextResponse.json({ error: "That subject is not in this Open Elective group." }, { status: 400 }) };
  }
  const ref = col(db, session.collegeId, "openElectiveBatchNames").doc(docId(params.groupId, params.subjectId, term.academicYear, term.semester));
  return { db, session, term, ref };
}

// ?groupId&subjectId&semester
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const c = await context(request, { groupId: url.searchParams.get("groupId") ?? "", subjectId: url.searchParams.get("subjectId") ?? "", semester: url.searchParams.get("semester") });
    if ("error" in c && c.error) return c.error;
    const snap = await c.ref!.get();
    return NextResponse.json({ names: (snap.data()?.names ?? []) as string[] });
  } catch (err) { return errorResponse(err, "[open-elective-batch-names GET]"); }
}

// { groupId, subjectId, semester, name } - makes a batch.
export async function POST(request: Request) {
  try {
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const c = await context(request, { groupId: String(body.groupId ?? ""), subjectId: String(body.subjectId ?? ""), semester: body.semester });
    if ("error" in c && c.error) return c.error;
    const name = cleanBatchName(body.name);
    if (!name) return NextResponse.json({ error: "Enter a batch name of up to 20 characters." }, { status: 400 });
    const snap = await c.ref!.get();
    const names = (snap.data()?.names ?? []) as string[];
    if (hasBatchName(names, name)) return NextResponse.json({ error: `Batch ${name} already exists.` }, { status: 409 });
    await c.ref!.set({ names: [...names, name], updatedAt: new Date().toISOString() }, { merge: true });
    return NextResponse.json({ names: [...names, name] }, { status: 201 });
  } catch (err) { return errorResponse(err, "[open-elective-batch-names POST]"); }
}

// ?groupId&subjectId&semester&name - deletes a batch: its students go back to "no batch". Refused while a faculty is
// assigned to it (remove that assignment on Teaching Assignments first).
export async function DELETE(request: Request) {
  try {
    const url = new URL(request.url);
    const groupId = url.searchParams.get("groupId") ?? "";
    const subjectId = url.searchParams.get("subjectId") ?? "";
    const c = await context(request, { groupId, subjectId, semester: url.searchParams.get("semester") });
    if ("error" in c && c.error) return c.error;
    const name = cleanBatchName(url.searchParams.get("name"));
    if (!name) return NextResponse.json({ error: "Select a batch." }, { status: 400 });
    const collegeId = c.session!.collegeId;
    const assigned = (await electiveAssignments(c.db!, collegeId, groupId)).find((a) => a.batch === name && a.subjectId === subjectId
      && a.semester === c.term!.semester && inAcademicYear(a, c.term!.academicYear));
    if (assigned) {
      return NextResponse.json({ error: `Batch ${name} has ${assigned.facultyName || "a faculty"} assigned. Remove that assignment on Teaching Assignments first.` }, { status: 409 });
    }
    const members = await col(c.db!, collegeId, "openElectiveEnrollments")
      .where("groupId", "==", groupId).where("subjectId", "==", subjectId)
      .where("academicYear", "==", c.term!.academicYear).where("semester", "==", c.term!.semester).where("electiveBatch", "==", name).get();
    const writer = new ChunkedBatch(c.db!);
    for (const d of members.docs) writer.update(d.ref, { electiveBatch: "" });
    await writer.commit();
    const snap = await c.ref!.get();
    const names = ((snap.data()?.names ?? []) as string[]).filter((n) => n !== name);
    await c.ref!.set({ names, updatedAt: new Date().toISOString() }, { merge: true });
    return NextResponse.json({ names, cleared: members.size });
  } catch (err) { return errorResponse(err, "[open-elective-batch-names DELETE]"); }
}

function errorResponse(err: unknown, label: string) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(label, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
