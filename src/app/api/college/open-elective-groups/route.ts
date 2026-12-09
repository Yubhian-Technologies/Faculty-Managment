export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { CURRICULUM_ROLES, subjectErrorResponse } from "@/lib/subjects/http";
import { cleanGroupName, groupCategory, groupSubjectsError, type GroupSubject } from "@/lib/openElectives/groupRules";

// Open Elective groups. Dean Academics (Principal / VP / Super Admin too) creates a group of OEC
// master subjects of one course + regulation. Membership lives ONLY on the group doc (subjects are
// written solely through SubjectMasterService). Phase 2 will refuse removing a subject that has
// enrollments.
const groups = (collegeId: string) => getAdminDb().collection("colleges").doc(collegeId).collection("openElectiveGroups");

async function loadSubjects(collegeId: string, ids: string[]): Promise<GroupSubject[]> {
  const col = getAdminDb().collection("colleges").doc(collegeId).collection("subjects");
  const snaps = await Promise.all([...new Set(ids)].map((id) => col.doc(id).get()));
  return snaps.filter((s) => s.exists).map((s) => ({ id: s.id, ...(s.data() as Omit<GroupSubject, "id">) }));
}

/** Every department's Course doc of a catalog course - the same set the Subjects list reads subjects through. */
async function courseIdsOf(collegeId: string, catalogId: string): Promise<string[]> {
  const snap = await getAdminDb().collection("colleges").doc(collegeId).collection("courses").where("catalogId", "==", catalogId).get();
  return snap.docs.map((d) => d.id);
}

/** subjectId -> group id for every group of the college (so "already in another group" needs no subject write). */
async function groupOfSubject(collegeId: string): Promise<Map<string, string>> {
  const snap = await groups(collegeId).get();
  const map = new Map<string, string>();
  for (const d of snap.docs) for (const sid of (d.data().subjectIds ?? []) as string[]) map.set(sid, d.id);
  return map;
}

export async function GET() {
  try {
    const session = await requireCollegeMember(...CURRICULUM_ROLES, "HOD", "PANEL_MEMBER");
    const snap = await groups(session.collegeId).get();
    return NextResponse.json({ groups: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
  } catch (err) {
    return subjectErrorResponse(err, "[open-elective-groups GET]");
  }
}

// { name, catalogId, regulation, category: "OEC" | "PEC" (default OEC), subjectIds } creates.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...CURRICULUM_ROLES);
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const name = cleanGroupName(body.name);
    if (!name.ok) return NextResponse.json({ error: name.error }, { status: 400 });
    const catalogId = String(body.catalogId ?? "");
    const regulation = String(body.regulation ?? "");
    const category = groupCategory(body.category);
    if (!catalogId || !regulation) return NextResponse.json({ error: "Select a course and regulation." }, { status: 400 });
    const subjectIds = Array.isArray(body.subjectIds) ? body.subjectIds.map(String) : [];

    const [subjects, taken, courseIds] = await Promise.all([loadSubjects(session.collegeId, subjectIds), groupOfSubject(session.collegeId), courseIdsOf(session.collegeId, catalogId)]);
    const error = groupSubjectsError(
      subjects.map((s) => ({ ...s, openElectiveGroupId: taken.get(s.id) })),
      subjectIds,
      { catalogId, regulation, category, courseIds },
    );
    if (error) return NextResponse.json({ error }, { status: 400 });

    const ref = groups(session.collegeId).doc();
    await ref.set({ name: name.name, catalogId, regulation, category, subjectIds, createdAt: new Date().toISOString(), createdByName: session.email });
    return NextResponse.json({ id: ref.id }, { status: 201 });
  } catch (err) {
    return subjectErrorResponse(err, "[open-elective-groups POST]");
  }
}

// { id, name?, subjectIds? } edits a group.
export async function PATCH(request: Request) {
  try {
    const session = await requireCollegeMember(...CURRICULUM_ROLES);
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const ref = groups(session.collegeId).doc(String(body.id ?? "_"));
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Group not found. It may have been deleted." }, { status: 404 });
    const data = snap.data() as { catalogId: string; regulation: string; category?: string };
    const group = { ...data, category: groupCategory(data.category) };
    const patch: Record<string, unknown> = {};

    if (body.name !== undefined) {
      const name = cleanGroupName(body.name);
      if (!name.ok) return NextResponse.json({ error: name.error }, { status: 400 });
      patch.name = name.name;
    }
    if (body.subjectIds !== undefined) {
      const subjectIds = Array.isArray(body.subjectIds) ? body.subjectIds.map(String) : [];
      const [subjects, taken, courseIds] = await Promise.all([loadSubjects(session.collegeId, subjectIds), groupOfSubject(session.collegeId), courseIdsOf(session.collegeId, group.catalogId)]);
      const error = groupSubjectsError(
        subjects.map((s) => ({ ...s, openElectiveGroupId: taken.get(s.id) })),
        subjectIds,
        { ...group, courseIds },
        snap.id,
      );
      if (error) return NextResponse.json({ error }, { status: 400 });
      patch.subjectIds = subjectIds;
    }
    await ref.update({ ...patch, updatedAt: new Date().toISOString() });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return subjectErrorResponse(err, "[open-elective-groups PATCH]");
  }
}
