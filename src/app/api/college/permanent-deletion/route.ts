export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { NextResponse } from "next/server";
import type { DocumentData, Firestore } from "firebase-admin/firestore";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { isCollegeAdmin, requireCollegeMember } from "@/lib/auth/verifySession";
import { PERMANENT_DELETION_KEY } from "@/lib/deletion/visibility";
import { getAdminAuth, getAdminDb } from "@/lib/firebase/admin";
import { actorOf } from "@/lib/audit/actorOf";
import { writeAuditLog } from "@/lib/audit/writeAuditLog";
import { canHodManageFacultyDepartment, getHodDepartmentScope } from "@/lib/departments/scope";
import { canHodEditDepartmentYear, type DepartmentYearRow } from "@/lib/departments/managedBranches";
import { collegeCategoryOf } from "@/lib/colleges/category";
import { afterFacultyWrite, StudentPostWrite } from "@/lib/records/postWrite";
import { compareStudentsBySectionThenRoll } from "@/lib/students/listOrder";
import type { DeletionBlocker } from "@/lib/people/blockers";
import { placeRestoredStudent } from "@/lib/deletion/studentRules";
import { blockersOf, linkedReason, recordImpact, studentRelatedCounts, type DeletionImpact } from "@/lib/deletion/impact";
import {
  COLLECTION_OF, DELETED_RECORDS, DELETION_KINDS, DeletionError, moveToBackup, personName, restoreFromBackup,
  type DeletedRecord, type DeletionKind,
} from "@/lib/deletion/core";
import { requirePasswordConfirm } from "@/lib/auth/passwordConfirm";

// Permanent Deletion (30-day backup) of students, faculty and supporting staff - lib/deletion/core.ts.
//   GET                         the backup list (an HOD: own departments)
//   GET   ?view=people&kind=    everyone this user may delete, independent of any page's filters or paging
//   GET   ?view=impact&kind=&ids=  what deleting those records would touch (read only, IMPACT_LIMIT per request)
//   POST  {kind, ids, reason, confirm: "DELETE", overrideBlockers?}
//   PATCH {kind, id}            restore
const ROLES = ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "HOD"] as const;
const LIMIT: Record<DeletionKind, number> = { student: 400, faculty: 100, staff: 100 };
/** Ids per impact request (they travel in the URL); the dialog asks in batches. */
const IMPACT_LIMIT = 100;
const AUDIT: Record<DeletionKind, [deleted: string, restored: string]> = {
  faculty: ["FACULTY_DELETED", "FACULTY_RESTORED"],
  staff: ["SUPPORTING_STAFF_DELETED", "SUPPORTING_STAFF_RESTORED"],
  student: ["STUDENT_DELETED", "STUDENT_RESTORED"],
};

type Session = Awaited<ReturnType<typeof requireCollegeMember>>;

/** The Super Admin may hide Permanent Deletion from a role (Navigation Visibility); hidden = refused here too. */
async function assertShown(db: Firestore, session: Session) {
  const snap = await db.collection("colleges").doc(session.collegeId).collection("settings").doc("navVisibility").get();
  const role = isCollegeAdmin(session) ? "COLLEGE_ADMIN" : session.role;
  const hidden = snap.data()?.hiddenItems?.[role] as string[] | undefined;
  if (hidden?.includes(PERMANENT_DELETION_KEY)) throw new DeletionError("Permanent Deletion is switched off for your role.", 403);
}

/** Null = the whole college; for an HOD, a check of one record against their departments. */
async function scopeCheck(db: Firestore, session: Session): Promise<(kind: DeletionKind, data: DocumentData) => Promise<boolean>> {
  if (session.role !== "HOD") return async () => true;
  const college = db.collection("colleges").doc(session.collegeId);
  const [scope, departments, courses] = await Promise.all([
    getHodDepartmentScope(db, session.collegeId, session.uid),
    college.collection("departments").get(),
    college.collection("courses").get(),
  ]);
  const rows = departments.docs.map((d) => ({ id: d.id, ...d.data() })) as unknown as DepartmentYearRow[];
  const catalogOf = new Map(courses.docs.map((c) => [c.id, c.get("catalogId") as string | undefined]));
  return async (kind, data) => kind === "student"
    ? canHodEditDepartmentYear(scope, rows, data.department, data.year, catalogOf.get(data.courseId ?? ""))
    : canHodManageFacultyDepartment(scope, data.department);
}

function errorResponse(err: unknown, where: string) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof DeletionError) return NextResponse.json({ error: err.message }, { status: err.status });
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(where, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

const kindOf = (raw: unknown): DeletionKind | null => DELETION_KINDS.find((k) => k === raw) ?? null;

/** The dialog's own list: only what it shows, plus what the HOD scope check reads. */
async function deletablePeople(db: Firestore, session: Session, kind: DeletionKind) {
  const [courses, snap, allowed] = await Promise.all([
    kind === "student" ? db.collection("colleges").doc(session.collegeId).collection("courses").get() : null,
    db.collection("colleges").doc(session.collegeId).collection(COLLECTION_OF[kind])
      .select("name", "legalName", "nameAsPerPan", "userUid", "employeeId", "rollNumber", "department", "year", "section", "courseId", "status", "designation")
      .get(),
    scopeCheck(db, session),
  ]);
  const rows: { id: string; data: DocumentData }[] = [];
  for (const d of snap.docs) {
    const data = d.data();
    if (data.userUid !== session.uid && (await allowed(kind, data))) rows.push({ id: d.id, data });
  }
  if (kind === "student") rows.sort((a, b) => compareStudentsBySectionThenRoll(a.data, b.data));
  else rows.sort((a, b) => personName(a.data).localeCompare(personName(b.data)));
  const courseName = new Map(courses?.docs.map((c) => [c.id, String(c.get("name") ?? "")]));
  const text = (v: unknown) => (v === undefined || v === null ? "" : String(v));
  return rows.map(({ id, data }) => ({
    id,
    // What the dialog's filters offer. No status stored = a regular student / an active employee.
    filters: {
      department: text(data.department),
      status: text(data.status) || (kind === "student" ? "REGULAR" : "ACTIVE"),
      ...(kind === "student"
        ? { course: courseName.get(data.courseId ?? "") ?? "", year: text(data.year), section: text(data.section) }
        : { designation: text(data.designation) }),
    },
    name: personName(data) || id,
    detail: [
      kind === "student" ? data.rollNumber : data.employeeId,
      data.department,
      kind === "student" && data.year ? `Year ${data.year}${data.section ? ` - ${data.section}` : ""}` : "",
    ].filter(Boolean).join(" · "),
  }));
}

const cleanIds = (raw: unknown[]) => [...new Set(raw.filter((v): v is string => typeof v === "string" && v !== "" && !v.includes("/")))];

/** The same refusals the delete makes (missing, outside the department, own record, still linked), without deleting. */
async function impactOf(db: Firestore, session: Session, kind: DeletionKind, ids: string[]): Promise<DeletionImpact> {
  const college = db.collection("colleges").doc(session.collegeId);
  const allowed = await scopeCheck(db, session);
  const impact: DeletionImpact = { blocked: [], loginsOff: 0, loginsKept: 0, related: [] };
  const deletable: string[] = [];
  // Ten at a time: the blocker checks are several queries each.
  for (let i = 0; i < ids.length; i += 10) {
    await Promise.all(ids.slice(i, i + 10).map(async (id) => {
      const snap = await college.collection(COLLECTION_OF[kind]).doc(id).get();
      const data = snap.data();
      if (!data) { impact.blocked.push({ id, name: id, reason: "Record not found" }); return; }
      const name = personName(data) || id;
      if (!(await allowed(kind, data))) { impact.blocked.push({ id, name: id, reason: "Outside your department" }); return; }
      if (data.userUid === session.uid) { impact.blocked.push({ id, name, reason: "You cannot delete your own record" }); return; }
      const found = await recordImpact(db, session.collegeId, kind, id, data);
      if (found.reason) { impact.blocked.push({ id, name, reason: found.reason }); return; }
      deletable.push(id);
      if (found.login === "off") impact.loginsOff++;
      if (found.login === "kept") impact.loginsKept++;
    }));
  }
  if (kind === "student") impact.related = await studentRelatedCounts(db, session.collegeId, deletable);
  return impact;
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const db = getAdminDb();
    await assertShown(db, session);
    const params = new URL(request.url).searchParams;
    const kind = kindOf(params.get("kind"));
    if (params.get("view") === "people") {
      if (!kind) return NextResponse.json({ error: "Select what to delete." }, { status: 400 });
      return NextResponse.json({ people: await deletablePeople(db, session, kind) });
    }
    if (params.get("view") === "impact") {
      const ids = cleanIds((params.get("ids") ?? "").split(","));
      if (!kind || ids.length === 0) return NextResponse.json({ error: "Select at least one record." }, { status: 400 });
      if (ids.length > IMPACT_LIMIT) return NextResponse.json({ error: `Select at most ${IMPACT_LIMIT} records at a time.` }, { status: 400 });
      return NextResponse.json(await impactOf(db, session, kind, ids));
    }
    const collection = db.collection("colleges").doc(session.collegeId).collection(DELETED_RECORDS);
    const [snap, allowed] = await Promise.all([(kind ? collection.where("kind", "==", kind) : collection).get(), scopeCheck(db, session)]);
    const records = [];
    for (const d of snap.docs) {
      const r = d.data() as DeletedRecord;
      if (r.status === "PURGED") continue;
      if (!(await allowed(r.kind, r.data))) continue;
      const iso = (v: unknown) => ((v as { toDate?: () => Date }).toDate?.() ?? new Date(v as Date)).toISOString();
      // The backed-up record itself stays on the server: it is only ever put back whole.
      records.push({
        kind: r.kind, id: r.recordId, name: r.name, department: r.department, reason: r.reason,
        deletedByName: r.deletedByName, deletedAt: iso(r.deletedAt), purgeAfter: iso(r.purgeAfter),
        status: r.status, loginNotDisabled: !!r.login && !r.login.disabled,
      });
    }
    records.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
    return NextResponse.json({ records });
  } catch (err) {
    return errorResponse(err, "[college/permanent-deletion GET]");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...ROLES);
    // A critical delete: the person's own password again (lib/auth/passwordConfirm.ts).
    const passwordRefused = await requirePasswordConfirm(request, session.uid);
    if (passwordRefused) return passwordRefused;
    const body = (await readJsonBody(request)) as { kind?: unknown; ids?: unknown; reason?: unknown; confirm?: unknown; overrideBlockers?: unknown };
    const kind = kindOf(body.kind);
    if (!kind) return NextResponse.json({ error: "Select what to delete." }, { status: 400 });
    const ids = Array.isArray(body.ids) ? cleanIds(body.ids) : [];
    if (ids.length === 0) return NextResponse.json({ error: "Select at least one record." }, { status: 400 });
    if (ids.length > LIMIT[kind]) return NextResponse.json({ error: `Select at most ${LIMIT[kind]} records at a time.` }, { status: 400 });
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    if (!reason) return NextResponse.json({ error: "Enter the reason." }, { status: 400 });
    if (body.confirm !== "DELETE") return NextResponse.json({ error: "Type DELETE to confirm." }, { status: 400 });

    const db = getAdminDb();
    await assertShown(db, session);
    const auth = await getAdminAuth();
    const college = db.collection("colleges").doc(session.collegeId);
    const [allowed, actor, collegeSnap] = await Promise.all([scopeCheck(db, session), actorOf(db, session.collegeId, session.uid), college.get()]);
    // A Test college may delete over the links (they are cleared when the record is erased).
    const testCollege = collegeCategoryOf(collegeSnap.data()) === "TEST";

    const deleted: string[] = [];
    const failed: { id: string; name: string; reason: string; blockers?: DeletionBlocker[]; canOverride?: boolean }[] = [];
    for (const id of ids) {
      let name = id;
      try {
        const snap = await college.collection(COLLECTION_OF[kind]).doc(id).get();
        if (!snap.exists) { failed.push({ id, name, reason: "Record not found" }); continue; }
        const data = snap.data()!;
        name = personName(data) || id;
        if (!(await allowed(kind, data))) { failed.push({ id, name, reason: "Outside your department" }); continue; }
        if (data.userUid === session.uid) { failed.push({ id, name, reason: "You cannot delete your own record" }); continue; }
        const blockers = await blockersOf(db, session.collegeId, kind, id, data);
        const canOverride = testCollege && kind !== "student";
        if (blockers.length > 0 && !(canOverride && body.overrideBlockers === true)) {
          failed.push({ id, name, reason: linkedReason(kind, blockers), blockers, canOverride });
          continue;
        }
        const record = await moveToBackup(db, auth, { collegeId: session.collegeId, kind, id, reason, actor });
        deleted.push(id);
        await writeAuditLog(db, session.collegeId, {
          action: AUDIT[kind][0], performedBy: session.uid, performedByName: actor.name, targetId: id,
          details: {
            name: record.name, reason,
            ...(data.userUid && !record.login ? { loginKept: true } : {}),
            ...(record.login && !record.login.disabled ? { loginNotDisabled: true } : {}),
          },
        });
      } catch (err) {
        console.error("[college/permanent-deletion POST]", id, err);
        failed.push({ id, name, reason: err instanceof DeletionError ? err.message : "Unable to delete this record. Try again." });
      }
    }

    await refresh(db, session.collegeId, kind, deleted);
    return NextResponse.json({ deleted, failed });
  } catch (err) {
    return errorResponse(err, "[college/permanent-deletion POST]");
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const body = (await readJsonBody(request)) as { kind?: unknown; id?: unknown };
    const kind = kindOf(body.kind);
    const id = typeof body.id === "string" && !body.id.includes("/") ? body.id : "";
    if (!kind || !id) return NextResponse.json({ error: "Select the record to restore." }, { status: 400 });

    const db = getAdminDb();
    await assertShown(db, session);
    const backup = await db.collection("colleges").doc(session.collegeId).collection(DELETED_RECORDS).doc(`${kind}_${id}`).get();
    if (!backup.exists) return NextResponse.json({ error: "Backup not found. It may already have been restored or erased." }, { status: 404 });
    if ((backup.data() as { status?: string }).status !== "PENDING") return NextResponse.json({ error: "Unable to restore: the record is already being erased." }, { status: 409 });
    if (!(await (await scopeCheck(db, session))(kind, (backup.data() as DeletedRecord).data))) {
      return NextResponse.json({ error: "This record is outside your department." }, { status: 403 });
    }
    const record = await restoreFromBackup(db, await getAdminAuth(), {
      collegeId: session.collegeId, kind, id,
      ...(kind === "student" ? { adjust: (data: DocumentData) => placeRestoredStudent(db, session.collegeId, data) } : {}),
    });
    const actor = await actorOf(db, session.collegeId, session.uid);
    await writeAuditLog(db, session.collegeId, {
      action: AUDIT[kind][1], performedBy: session.uid, performedByName: actor.name, targetId: id, details: { name: record.name },
    });
    await refresh(db, session.collegeId, kind, [id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err, "[college/permanent-deletion PATCH]");
  }
}

async function refresh(db: Firestore, collegeId: string, kind: DeletionKind, ids: string[]) {
  if (ids.length === 0) return;
  if (kind === "student") {
    const effects = new StudentPostWrite();
    effects.listsChanged(collegeId);
    effects.gatePasses(collegeId, ids);
    await effects.run(db);
  } else if (kind === "faculty") {
    await afterFacultyWrite(collegeId);
  }
}
