export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { cachedCollectionDocs } from "@/lib/firestore/sharedReads";
import { placeInSections } from "@/lib/openElectives/batchRoster";
import { enrollmentId, studentBlock } from "@/lib/openElectives/enrollmentRules";
import { rollKey } from "@/lib/students/rollNumberUniqueness";
import { compareStudentsBySectionThenRoll } from "@/lib/students/listOrder";
import { managesClass, programmeContext, programmeErrorResponse } from "@/lib/programmes/access";
import { batchPlans, classClashes, classEnrollments, classRef, college, sortedBatches, syncProgrammeClass, type ProgrammeClassDoc } from "@/lib/programmes/server";
import { cleanProgrammeBatch, PROGRAMME_BATCH, PROGRAMME_LABELS, programmeBatchLabel, programmeBranchBlock } from "@/lib/programmes/rules";
import { buildPeriodGrid } from "@/lib/programmes/grid";
import { classAttendance } from "@/lib/programmes/summary";
import type { StudentRecord } from "@/types";

const MAX_PER_CALL = 300;

const row = (s: StudentRecord) => ({ id: s.id, rollNumber: s.rollNumber ?? "", name: s.name, department: s.department, section: s.section ?? "" });

// ?year&semester -> the Honors and Minor subjects this caller can work on.
// + &classId      -> that class: its students (each with their batch), the caller's students still to add, and the batches.
//   &batch (default 1) picks the batch whose faculty, periods and period grid are returned.
//   &part=candidates -> only the caller's students still to add. Kept apart because it reads every regular student of the
//   year in the caller's departments: it is fetched when the HOD opens the "add students" list, not on every Load.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const url = new URL(request.url);
    const db = getAdminDb();
    const ctx = await programmeContext(db, session, { year: url.searchParams.get("year"), semester: url.searchParams.get("semester") });
    if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

    // Honors: the caller's own departments' subjects. Minor: every department's (students come from other branches).
    const manages = new Map(await Promise.all(ctx.offerings.map(async (o) => [o.classId, await managesClass(ctx.auth, o)] as const)));
    const visible = ctx.offerings.filter((o) => o.kind === "MINOR" || manages.get(o.classId));
    const classId = url.searchParams.get("classId");
    if (!classId) return NextResponse.json({ classes: visible.map((o) => ({ ...o, canManage: manages.get(o.classId) })) });

    const offering = visible.find((o) => o.classId === classId);
    if (!offering) return NextResponse.json({ error: "Subject not found. It may have been deleted." }, { status: 404 });
    const canManage = !!manages.get(classId);
    const c = college(db, session.collegeId);

    if (url.searchParams.get("part") === "candidates") {
      const [enrolledSnap, courses, ...ownSnaps] = await Promise.all([
        classEnrollments(db, session.collegeId, classId, ctx.term),
        cachedCollectionDocs(db, session.collegeId, "courses"),
        ...Array.from({ length: Math.ceil(ctx.auth.departments.length / 30) }, (_, i) =>
          c.collection("students").where("department", "in", ctx.auth.departments.slice(i * 30, i * 30 + 30))
            .where("status", "==", "REGULAR").where("year", "==", ctx.year).get()),
      ]);
      const chosen = new Set(enrolledSnap.docs.map((d) => String(d.get("studentId"))));
      const catalogOf = new Map(courses.map((d) => [d.id, String((d.data() as { catalogId?: string }).catalogId ?? "")]));
      const candidates: StudentRecord[] = [];
      for (const snap of ownSnaps) {
        for (const d of snap.docs) {
          const s = { ...(d.data() as StudentRecord), id: d.id };
          if (chosen.has(s.id) || !(await ctx.auth.canEnroll(s))) continue;
          if (programmeBranchBlock(offering.kind, offering.department, s)) continue;
          const catalog = s.courseId ? catalogOf.get(s.courseId) : "";
          if (catalog && offering.catalogId && catalog !== offering.catalogId) continue;
          candidates.push(s);
        }
      }
      candidates.sort(compareStudentsBySectionThenRoll);
      return NextResponse.json({ candidates: candidates.map(row) });
    }

    const [enrolledSnap, klassSnap] = await Promise.all([
      classEnrollments(db, session.collegeId, classId, ctx.term),
      classRef(db, session.collegeId, classId, ctx.term).get(),
    ]);
    const enrolledIds = enrolledSnap.docs.map((d) => String(d.get("studentId")));
    const batchOfStudent = new Map(enrolledSnap.docs.map((d) => [String(d.get("studentId")), String(d.get("electiveBatch") ?? PROGRAMME_BATCH)]));
    const enrolledDocs = enrolledIds.length ? await db.getAll(...enrolledIds.map((id) => c.collection("students").doc(id))) : [];
    const enrolled = enrolledDocs.filter((s) => s.exists).map((s) => ({ ...(s.data() as StudentRecord), id: s.id })).sort(compareStudentsBySectionThenRoll);

    const attendance = await classAttendance(db, session.collegeId, classId, ctx.term);

    // The offering department sees the whole class; anyone else only their own students.
    const students = [];
    for (const s of enrolled) {
      const mine = await ctx.auth.canEnroll(s);
      if (canManage || mine) students.push({ ...row(s), batch: batchOfStudent.get(s.id) ?? PROGRAMME_BATCH, canRemove: mine, ...(attendance.byStudent.get(s.id) ?? { held: 0, attended: 0, percentage: 0 }) });
    }
    const klass = klassSnap.data() as ProgrammeClassDoc | undefined;
    const plans = batchPlans(klass);
    const wantedBatch = cleanProgrammeBatch(url.searchParams.get("batch"));
    const batch = plans[wantedBatch] ? wantedBatch : PROGRAMME_BATCH;
    const plan = plans[batch];
    const batches = sortedBatches([...Object.keys(plans), ...batchOfStudent.values()]).map((b) => ({
      batch: b, label: programmeBatchLabel(b), facultyId: plans[b]?.facultyId ?? "", facultyName: plans[b]?.facultyName ?? "",
      periods: plans[b]?.periods ?? [], students: enrolledIds.filter((id) => (batchOfStudent.get(id) ?? PROGRAMME_BATCH) === b).length,
    }));
    let grid = null;
    if (canManage && plan.facultyId) {
      const built = await buildPeriodGrid(db, session.collegeId, offering, ctx.term.semester);
      const inBatch = enrolled.filter((s) => (batchOfStudent.get(s.id) ?? PROGRAMME_BATCH) === batch);
      const roster = await placeInSections(db, session.collegeId, inBatch);
      const clashes = await classClashes(db, session.collegeId, classId, ctx.term, roster, built.cells, plan.facultyId, batch);
      const blocked: Record<string, string> = {};
      for (const x of clashes) blocked[`${x.day}|${x.periodNumber}`] ??= `${x.section}: ${x.reason}`;
      grid = { days: built.days, periods: built.periods, blocked };
    }
    return NextResponse.json({
      class: { ...offering, canManage, batch, facultyId: plan.facultyId ?? "", facultyName: plan.facultyName ?? "", periods: plan.periods ?? [] },
      batches,
      students, total: enrolled.length, held: attendance.held, grid,
    });
  } catch (err) {
    return programmeErrorResponse(err, "[programme-enrollments GET]");
  }
}

// { year, semester, classId, studentIds | rollNumbers, batch? (the batch to add to, default 1), preview?, remove? }.
// { ..., moveToBatch: "2" } moves students already in the class to another batch. Each student is judged on their own.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const db = getAdminDb();
    const ctx = await programmeContext(db, session, { year: body.year, semester: body.semester });
    if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
    const offering = ctx.offerings.find((o) => o.classId === String(body.classId ?? ""));
    if (!offering) return NextResponse.json({ error: "Subject not found. It may have been deleted." }, { status: 404 });

    const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))] : []);
    const studentIds = list(body.studentIds);
    const rolls = list(body.rollNumbers).map((r) => r.toUpperCase());
    if (studentIds.length + rolls.length === 0) return NextResponse.json({ error: "Select at least one student." }, { status: 400 });
    if (studentIds.length + rolls.length > MAX_PER_CALL) return NextResponse.json({ error: `Select at most ${MAX_PER_CALL} students at a time.` }, { status: 400 });
    const remove = body.remove === true;
    const preview = body.preview === true;
    const moveTo = body.moveToBatch !== undefined ? cleanProgrammeBatch(body.moveToBatch) : null;
    const c = college(db, session.collegeId);
    const klassNow = (await classRef(db, session.collegeId, offering.classId, ctx.term).get()).data() as ProgrammeClassDoc | undefined;
    const plans = batchPlans(klassNow);
    const addBatch = cleanProgrammeBatch(body.batch);
    const targetBatch = moveTo ?? addBatch;
    if (!remove && !plans[targetBatch]) return NextResponse.json({ error: `${programmeBatchLabel(targetBatch)} not found. It may have been removed.` }, { status: 404 });

    const results: { rollNumber: string; name: string; department: string; section: string; reason: string }[] = [];
    const students: StudentRecord[] = [];
    if (studentIds.length) {
      for (const s of await db.getAll(...studentIds.map((id) => c.collection("students").doc(id)))) {
        if (s.exists) students.push({ ...(s.data() as StudentRecord), id: s.id });
      }
    }
    if (rolls.length) {
      const found = new Map<string, StudentRecord>();
      for (let i = 0; i < rolls.length; i += 30) {
        const snap = await c.collection("students").where("rollNumber", "in", rolls.slice(i, i + 30)).get();
        for (const d of snap.docs) found.set(rollKey(d.get("rollNumber")), { ...(d.data() as StudentRecord), id: d.id });
      }
      for (const roll of rolls) {
        const s = found.get(rollKey(roll));
        if (s) students.push(s);
        else results.push({ rollNumber: roll, name: "", department: "", section: "", reason: "Not found" });
      }
    }

    const say = (s: StudentRecord, reason: string) => results.push({ rollNumber: s.rollNumber ?? "", name: s.name, department: s.department, section: s.section ?? "", reason });
    const courses = await cachedCollectionDocs(db, session.collegeId, "courses");
    const catalogOf = new Map(courses.map((d) => [d.id, String((d.data() as { catalogId?: string }).catalogId ?? "")]));
    const idFor = (studentId: string) => enrollmentId(offering.classId, ctx.term.academicYear, ctx.term.semester, studentId);
    const eligible: StudentRecord[] = [];
    for (const s of students) {
      if (!(await ctx.auth.canEnroll(s))) { say(s, "Outside your department"); continue; }
      const existing = await c.collection("openElectiveEnrollments").doc(idFor(s.id)).get();
      if (remove) { if (existing.exists) eligible.push(s); else say(s, "Not in this class"); continue; }
      if (moveTo) {
        if (!existing.exists) say(s, "Not in this class");
        else if (String(existing.get("electiveBatch") ?? PROGRAMME_BATCH) === moveTo) say(s, `Already in ${programmeBatchLabel(moveTo)}`);
        else eligible.push(s);
        continue;
      }
      if (existing.exists) { say(s, "Already added"); continue; }
      const block = studentBlock(s.status);
      if (block) { say(s, block); continue; }
      if (s.year !== offering.year) { say(s, `Not in Year ${offering.year}`); continue; }
      const branch = programmeBranchBlock(offering.kind, offering.department, s);
      if (branch) { say(s, branch); continue; }
      const catalog = s.courseId ? catalogOf.get(s.courseId) : "";
      if (catalog && offering.catalogId && catalog !== offering.catalogId) { say(s, "Studies another course"); continue; }
      const mine = await c.collection("openElectiveEnrollments").where("studentId", "==", s.id).where("academicYear", "==", ctx.term.academicYear).get();
      const other = mine.docs.find((d) => d.get("programme") && d.get("programme") !== offering.kind);
      if (other) { say(s, `Already in a ${PROGRAMME_LABELS[other.get("programme") as "HONORS" | "MINOR"]} subject`); continue; }
      eligible.push(s);
    }

    // A student whose timetable clashes with the class's periods can't join it.
    let accepted = eligible;
    if (!remove && eligible.length) {
      const targetPlan = plans[targetBatch];
      const roster = await placeInSections(db, session.collegeId, eligible);
      const placed = new Set(roster.students.map((r) => r.student.id));
      for (const s of eligible) if (!placed.has(s.id)) say(s, "Section not found");
      accepted = eligible.filter((s) => placed.has(s.id));
      const clashes = await classClashes(db, session.collegeId, offering.classId, ctx.term, roster, targetPlan.facultyId ? targetPlan.periods ?? [] : [], undefined, targetBatch);
      if (clashes.length) {
        const why = new Map(clashes.map((x) => [x.section, `Clash on ${x.day} period ${x.periodNumber}: ${x.reason}`]));
        accepted = accepted.filter((s) => {
          const reason = why.get(s.rollNumber || s.name);
          if (reason) say(s, reason);
          return !reason;
        });
      }
    }
    for (const s of accepted) say(s, "");
    if (preview || accepted.length === 0) return NextResponse.json({ changed: 0, ready: accepted.length, results });

    const writer = new ChunkedBatch(db);
    const now = new Date().toISOString();
    for (const s of accepted) {
      const ref = c.collection("openElectiveEnrollments").doc(idFor(s.id));
      if (remove) writer.delete(ref);
      else if (moveTo) writer.update(ref, { electiveBatch: moveTo });
      else writer.set(ref, {
        groupId: offering.classId, subjectId: offering.subjectId, programme: offering.kind, electiveBatch: addBatch,
        studentId: s.id, studentName: s.name, rollNumber: s.rollNumber ?? "", department: s.department, section: s.section ?? "",
        year: s.year, academicYear: ctx.term.academicYear, semester: ctx.term.semester, enrolledAt: now, byUid: session.uid, byName: session.email,
      });
    }
    await writer.commit();
    const warning = await syncProgrammeClass(db, session.collegeId, offering, ctx.term, session);
    return NextResponse.json({ changed: accepted.length, ready: accepted.length, results, ...(warning ? { warning } : {}) });
  } catch (err) {
    return programmeErrorResponse(err, "[programme-enrollments POST]");
  }
}
