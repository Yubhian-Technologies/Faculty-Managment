/**
 * VWU, 18-24/12/2026: six classes a CRT handler covered (leave) or took over (Adjust a Class) were saved as CRT, under
 * another subject, or not counted at all, because the app took the handler's CRT period as their own subject (fixed in
 * lib/leave/substituteTeaching.ts + lib/classAdjustments). This moves each to the class that was really taken, with the
 * SAME marks, so no faculty member has to mark anything again.
 *
 * For each record (listed below, nothing else is touched):
 *   - a studentAttendance session is created under the right subject (attendance only, by the person who marked it);
 *   - the wrong counted session made from it (mirroredFrom) is MOVED to studentAttendanceSetAside, never deleted;
 *   - the crtAttendance record stays (it is never counted) and is noted `backfilledTo`;
 *   - the students' totals for that section + date are recomputed from the live SUBMITTED sessions.
 *
 * DRY RUN by default (writes nothing); --apply writes, after saving a backup to backups/. Safe to run again.
 * Usage: node scripts/backfill-crt-cover-vwu.mjs [--apply]
 */
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const COLLEGE = "c3a1195c049c44ca9945"; // VISHNU WOMEN'S UNIVERSITY

// crt = the crtAttendance record that holds the marks; assignment = the teaching assignment of the class really taken.
const RECORDS = [
  { crt: "crt_PGV3aH72ldiNjLZXTv8A_imxoj41q4caou_2026-12-18_3", assignment: "WtrYDwvpbFCJsSemjbJr", subject: "Electromagnetic Waves and Transmission Lines" },
  { crt: "crt_6ZkrndZhjNm8w5ieZfNq_imxrcx177nan5_2026-12-19_2", assignment: "IjWCTNhSd1t9sJu05gwm", subject: "Technical Paper Writing & IPR" },
  { crt: "crt_haVtGC2NsGnWPUzl33B8_imxo67w6v4y50_2026-12-19_4", assignment: "wEDHvKtnJNMwt79vUAKX", subject: "Counselling" },
  { crt: "crt_sLoPT8iFUeYeTrBSsOwn_imxrd3vrrnb7z_2026-12-22_5", assignment: "4nUwBFRQYYSyCDDS0VE3", subject: "Microprocessors & Microcontrollers" },
  { crt: "crt_bDFVkNjTFR6PswYL7V7l_imxojqh2sinaa_2026-12-23_2", assignment: "Dp0Q89l5IVcjiqjQwRq1", subject: "Operating Systems" },
  { crt: "crt_DtJQlyNUAIvD9pMsoI86_imxojn0h70um6_2026-12-24_3", assignment: "yHFLfYBiVzsfPvUWSOu0", subject: "Probability & Statistics" },
];

const { apply } = parseArgs();
const { db } = init();
banner(apply);
const college = db.collection("colleges").doc(COLLEGE);
const live = college.collection("studentAttendance");
const aside = college.collection("studentAttendanceSetAside");
const tallies = college.collection("studentAttendanceTally");
const attended = (s) => s === "PRESENT" || s === "ON_DUTY"; // lib/studentAttendance/counting.ts isAttendedMark

const plan = [];
const days = new Map(); // `${sectionId}|${date}` -> students whose totals to recompute
for (const r of RECORDS) {
  const crtRef = college.collection("crtAttendance").doc(r.crt);
  const [crtSnap, assignSnap] = await Promise.all([crtRef.get(), college.collection("teachingAssignments").doc(r.assignment).get()]);
  const skip = (why) => console.log(`SKIP ${r.crt}: ${why}`);
  if (!crtSnap.exists) { skip("the CRT record is not there."); continue; }
  if (!assignSnap.exists) { skip("the teaching assignment is not there."); continue; }
  const x = crtSnap.data();
  const a = assignSnap.data();
  if (x.status !== "SUBMITTED") { skip(`the CRT record is ${x.status}.`); continue; }
  if (a.subjectName !== r.subject || a.sectionId !== x.sectionId) { skip(`assignment is ${a.subjectName}, not ${r.subject} of this section.`); continue; }
  const day = `${x.sectionId}|${x.date}`;
  days.set(day, days.get(day) ?? new Set());
  for (const e of x.entries) days.get(day).add(e.studentId);

  const sameTime = (await live.where("sectionId", "==", x.sectionId).where("date", "==", x.date).get()).docs.filter((d) => d.get("periodNumber") === x.periodNumber);
  const wrong = sameTime.filter((d) => d.get("mirroredFrom") === r.crt);
  const right = sameTime.find((d) => d.id === `${r.assignment}_${x.date}_${x.periodNumber}` || (d.get("subjectId") === a.subjectId && !d.get("mirroredFrom")));
  for (const d of wrong) for (const e of d.get("entries") ?? []) days.get(day).add(e.studentId);
  if (right) { skip(right.get("backfilledFrom") === r.crt ? "already backfilled." : `${r.subject} already has a session by ${right.get("facultyName")} - check by hand.`); continue; }

  const adj = x.classAdjustment ?? {};
  const byLeave = adj.adjustmentId === "LEAVE";
  const session = {
    collegeId: COLLEGE, department: x.department, assignmentId: r.assignment,
    sectionId: x.sectionId, sectionName: x.sectionName, year: x.year, semester: x.semester, academicYear: x.academicYear,
    subjectId: a.subjectId, subjectName: a.subjectName, ...(a.subjectCode ? { subjectCode: a.subjectCode } : {}),
    facultyId: x.facultyId, facultyName: x.facultyName,
    ...(byLeave ? { substituteForFacultyId: adj.fromFacultyId, substituteForFacultyName: adj.fromFacultyName } : {}),
    classAdjustment: adj, attendanceOnly: true,
    date: x.date, periodNumber: x.periodNumber, status: "SUBMITTED",
    entries: x.entries, totalStudents: x.entries.length, presentCount: x.entries.filter((e) => e.status === "PRESENT").length,
    classNotes: `Attendance only - substitute: ${x.facultyName}`,
    submittedAt: x.submittedAt ?? x.createdAt, createdAt: x.createdAt, updatedAt: new Date(),
    backfilledFrom: r.crt, backfilledAt: new Date(),
  };
  plan.push({ crtRef, crtSnap, session, wrong });
  console.log(`\n${x.date}  ${x.sectionName}  P${x.periodNumber}  (marked by ${x.facultyName})`);
  console.log(`  add:       ${a.subjectName} - ${session.presentCount} of ${session.totalStudents} present`);
  console.log(`  set aside: ${wrong.map((d) => `${d.get("subjectName")} under ${d.get("facultyName")}`).join(", ") || "nothing (it was not counted)"}`);
}

console.log(`\n${plan.length} of ${RECORDS.length} record(s) to move; student totals to recompute for ${days.size} section-day(s).`);
if (!apply) { console.log("Nothing was written. Add --apply to write."); process.exit(0); }

if (plan.length) {
  const runId = `reset-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const backup = plan.flatMap((p) => [p.crtSnap, ...p.wrong].map((d) => ({ path: d.ref.path, data: d.data() })));
  console.log(`backup: ${writeBackup(`crt-cover-${runId}`, { created: plan.map((p) => `${p.session.assignmentId}_${p.session.date}_${p.session.periodNumber}`), before: backup })}`);
  await college.collection("auditLogs").add({
    collegeId: COLLEGE, action: "STUDENT_ATTENDANCE_RESET", performedBy: "maintenance-script", performedByName: "Maintenance script", targetId: runId,
    details: { runId, reason: "Classes covered by CRT handlers were saved as CRT or another subject", records: plan.map((p) => p.crtRef.id) },
    timestamp: new Date(),
  });
  for (const p of plan) {
    const batch = db.batch(); // one record, all or nothing
    const id = `${p.session.assignmentId}_${p.session.date}_${p.session.periodNumber}`;
    batch.create(live.doc(id), p.session);
    for (const d of p.wrong) {
      batch.create(aside.doc(`${d.id}__${runId}`), { ...d.data(), resetRunId: runId, resetSessionId: d.id, resetAt: new Date() });
      batch.delete(d.ref, { lastUpdateTime: d.updateTime });
    }
    batch.update(p.crtRef, { backfilledTo: id }, { lastUpdateTime: p.crtSnap.updateTime });
    await batch.commit();
    console.log(`moved: ${id}`);
  }
}

// Each section + date: every student's totals = what the live SUBMITTED sessions say (as lib/studentAttendance/dayTally.ts).
let written = 0;
for (const [day, students] of days) {
  const [sectionId, date] = day.split("|");
  const sessions = (await live.where("sectionId", "==", sectionId).where("date", "==", date).get()).docs.map((d) => d.data()).filter((s) => s.status === "SUBMITTED");
  const cells = new Map();
  const names = {};
  for (const s of sessions) {
    names[s.subjectId] = { name: s.subjectName ?? "", code: s.subjectCode ?? "" };
    for (const e of s.entries ?? []) {
      students.add(e.studentId);
      const subjects = cells.get(e.studentId) ?? {};
      const c = (subjects[s.subjectId] ??= { h: 0, a: 0 });
      c.h += 1;
      if (attended(e.status)) c.a += 1;
      cells.set(e.studentId, subjects);
    }
  }
  const batch = db.batch();
  for (const id of students) {
    const value = cells.get(id);
    const mine = Object.fromEntries(Object.keys(value ?? {}).map((s) => [s, names[s]]));
    batch.set(tallies.doc(`${id}_${date.slice(0, 7)}`),
      { studentId: id, month: date.slice(0, 7), sections: { [sectionId]: { [date]: value ?? FieldValue.delete() } }, names: mine },
      { mergeFields: [new FieldPath("sections", sectionId, date), "studentId", "month", ...Object.keys(mine).map((s) => new FieldPath("names", s))] });
    written += 1;
  }
  await batch.commit();
}
console.log(`student totals recomputed (${written} update(s))\ndone.`);
