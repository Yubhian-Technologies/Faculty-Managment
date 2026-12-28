/* eslint-disable @typescript-eslint/no-explicit-any -- one-off script over raw Firestore rows */
/**
 * Brings VWU's R26 Semester 1 branch subjects in line with "R26 Vishnupeople data.xlsx" (24/12/2026):
 *   1. removes the branch assignments the workbook does not list (master subjects stay; other branches use them);
 *   2. renames the two labs through the app's own rename job (every copy of the name is updated).
 * It uses the same code as the app (SubjectInstanceService, SubjectMasterService.beginRename, runRenameJob).
 *
 *   npx tsx --env-file=.env scripts/sync-vwu-r26-sem1-subjects.mts            -> DRY RUN, writes nothing to Firestore
 *   npx tsx --env-file=.env scripts/sync-vwu-r26-sem1-subjects.mts --apply    -> writes
 *
 * Run scripts/backup-vwu-r26-subjects.mjs first. Counselling / Library (non-teaching) are kept.
 * An assignment with faculty, timetable periods or attendance in that branch's sections is never removed.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { getAdminDb } from "../src/lib/firebase/admin";
import { SubjectInstanceService, teachingAssignmentUsesInstance } from "../src/lib/subjects/services/SubjectInstanceService";
import { SubjectMasterService } from "../src/lib/subjects/services/SubjectMasterService";
import { RENAME_STEPS, runRenameJob } from "../src/lib/subjects/rename";
import { writeAuditLogSafe } from "../src/lib/audit/safeAuditLog";

const COLLEGE = "c3a1195c049c44ca9945"; // Vishnu Women's University
const SEMESTER = 1;
const ACTOR = { uid: "script:sync-vwu-r26-sem1-subjects", name: "Subject update script" };

// Department code -> the workbook's subject codes without the "UG26" prefix.
const WORKBOOK: Record<string, string> = {
  CE: "BS1T04 BS1T10 CE1T01 CS1T01 ME1T02 BS1P12 CE1P02 CS1P03 EC1P04",
  EEE: "BS1T03 BS1T09 EE1T01 CS1T01 EE1T02 BS1P11 EE1P04 CS1P03 EC1P04",
  ME: "BS1T04 BS1T10 EE1T03 CS1T01 ME1T01 BS1P12 ME1P03 CS1P03 EC1P04",
  ECE: "BS1T03 BS1T09 EC1T01 CS1T01 EC1T02 BS1P11 EC1P03 CS1P03 EC1P04",
  CSE: "BS1T02 BS1T06 BS1T13 CS1T01 CS1T02 BS1P08 BS1P14 CS1P03 BS1P15",
  IT: "BS1T02 BS1T09 BS1T13 CS1T01 CS1T02 BS1P11 BS1P14 CS1P03 EC1P04",
  CAD: "BS1T01 BS1T05 BS1T13 CS1T01 CS1T02 BS1P07 BS1P14 CS1P03 BS1P15",
  CSM: "BS1T01 BS1T05 BS1T13 CS1T01 CS1T02 BS1P07 BS1P14 CS1P03 BS1P15",
  CS: "BS1T02 BS1T09 BS1T13 CS1T01 CS1T02 BS1P11 BS1P14 CS1P03 EC1P04",
  EVT: "BS1T03 BS1T09 EC1T01 CS1T01 EC1T02 BS1P11 EC1P03 CS1P03 EC1P04",
};
const RENAMES = [
  { code: "UG26BS1P07", from: "Fundamentals of Physics for AI Lab", to: "Physics for AI Lab" },
  { code: "UG26BS1P08", from: "Principles of Modern Physics Lab", to: "Modern Physics Lab" },
];
const EXPECTED_REMOVALS = 54;
// Collections that may name a subject for one branch or section but are not covered by the unassign guard.
const REVIEW = ["midBankAssignments", "midQuestionBanks", "midPaperChoices", "midTimetables", "internalExamMarks", "facultyAssignmentRequests",
  "labAttendanceAllocations", "timetableDrafts", "examNotifications", "subjectFeedbackRounds"];

const apply = process.argv.includes("--apply");

type Row = Record<string, any> & { id: string };

async function main() {
  const db = getAdminDb();
  const college = db.collection("colleges").doc(COLLEGE);
  const rows = async (name: string): Promise<Row[]> => (await college.collection(name).get()).docs.map((d) => ({ ...d.data(), id: d.id }));
  console.log(`Firebase project: ${process.env.FIREBASE_ADMIN_PROJECT_ID}`);
  console.log(apply ? "MODE: APPLY (writing)\n" : "MODE: DRY RUN (no writes) - add --apply to write\n");

  const [departments, sections, subjects, assignments, teaching, slots, courses] = await Promise.all(
    ["departments", "sections", "subjects", "subjectSemesterAssignments", "teachingAssignments", "timetableSlots", "courses"].map(rows),
  );
  const coursesById = new Map(courses.map((c) => [c.id, c as any]));
  const r26 = new Map(subjects.filter((s) => s.regulation === "R26").map((s) => [s.id, s]));
  const reviewDocs: { collection: string; id: string; text: string }[] = [];
  for (const name of REVIEW) for (const d of await rows(name)) reviewDocs.push({ collection: name, id: d.id, text: JSON.stringify(d) });

  // ── 1. removals ──
  const removals: { dept: Row; a: Row; blockers: string[]; review: string[] }[] = [];
  const missing: string[] = [];
  for (const [deptCode, list] of Object.entries(WORKBOOK)) {
    const found = departments.filter((d) => d.code === deptCode);
    if (found.length !== 1) throw new Error(`Expected one department with code ${deptCode}, found ${found.length}.`);
    const dept = found[0];
    const wanted = new Set(list.split(" ").map((c) => `UG26${c}`));
    const have = assignments.filter((a) => a.departmentId === dept.id && a.semester === SEMESTER && r26.has(a.subjectId));
    for (const code of wanted) if (!have.some((a) => a.subjectCode === code)) missing.push(`${deptCode} ${code}`);
    const mine = sections.filter((s) => s.year === 1 && (s.departmentId === dept.id || (s.secondaryDepartmentIds ?? []).includes(dept.id)));
    const sectionIds = new Set(mine.map((s) => s.id));
    for (const a of have) {
      if (wanted.has(a.subjectCode) || a.type === "NON_TEACHING" || r26.get(a.subjectId)?.type === "NON_TEACHING") continue;
      const blockers: string[] = [];
      const inSections = (list: Row[]) => list.filter((x) => x.subjectId === a.subjectId && sectionIds.has(x.sectionId)).length;
      const taught = inSections(teaching), periods = inSections(slots);
      const attendance = sectionIds.size
        ? (await college.collection("studentAttendance").where("subjectId", "==", a.subjectId).select("sectionId").get()).docs.filter((d) => sectionIds.has(d.get("sectionId"))).length
        : 0;
      const guard = teaching.some((t) => t.subjectId === a.subjectId && teachingAssignmentUsesInstance(t as any, { departmentId: dept.id, semester: SEMESTER, year: a.year }, departments as any, coursesById));
      if (taught) blockers.push(`${taught} faculty assignments`);
      if (periods) blockers.push(`${periods} timetable periods`);
      if (attendance) blockers.push(`${attendance} attendance records`);
      if (guard && !taught) blockers.push("the app's unassign guard finds a faculty assignment");
      const keys = [dept.id, ...sectionIds];
      // A faculty allocation request names the department asked to SUPPLY the faculty, so only its section counts.
      const review = reviewDocs
        .filter((d) => d.text.includes(a.subjectId) && (d.collection === "facultyAssignmentRequests" ? [...sectionIds] : keys).some((k) => d.text.includes(k)))
        .map((d) => `${d.collection}/${d.id}`);
      removals.push({ dept, a, blockers, review });
    }
  }
  const ready = removals.filter((r) => r.blockers.length === 0 && r.review.length === 0);
  console.log(`REMOVALS: ${removals.length} found (expected ${EXPECTED_REMOVALS}), ${ready.length} ready, ${removals.length - ready.length} held back`);
  for (const r of removals) {
    const why = [...r.blockers, ...r.review.map((x) => `check ${x}`)];
    console.log(`  ${why.length ? "HELD  " : "remove"} ${r.dept.code.padEnd(4)} ${r.a.subjectCode}  ${r.a.subjectName}${why.length ? `  <- ${why.join(", ")}` : ""}`);
  }
  if (missing.length) console.log(`\nIn the workbook but not assigned (not added by this script): ${missing.join(", ")}`);

  // ── 2. renames ──
  const master = new SubjectMasterService(db);
  const renames: { id: string; code: string; from: string; to: string; counts: Record<string, number> }[] = [];
  console.log("\nRENAMES");
  for (const r of RENAMES) {
    const found = [...r26.values()].filter((s) => s.code === r.code);
    if (found.length !== 1) throw new Error(`Expected one R26 subject ${r.code}, found ${found.length}.`);
    const s = found[0];
    if (s.name === r.to) { console.log(`  ${r.code}: already "${r.to}"`); continue; }
    if (s.name !== r.from) throw new Error(`${r.code} is now "${s.name}", not "${r.from}". Check before renaming.`);
    const preview = await master.beginRename({ collegeId: COLLEGE, id: s.id, name: r.to, code: r.code, preview: true, actor: ACTOR });
    if (!preview.preview) throw new Error("Expected a preview.");
    const counts: Record<string, number> = {};
    console.log(`  ${r.code}: "${r.from}" -> "${r.to}"`);
    for (const c of preview.counts) if (c.count) { counts[c.key] = c.count; console.log(`      ${c.label}: ${c.count}`); }
    const uncounted = preview.counts.filter((c) => c.count === null).map((c) => c.label);
    console.log(`      found while running: ${uncounted.join(", ")}`);
    renames.push({ id: s.id, code: r.code, from: r.from, to: r.to, counts });
  }

  mkdirSync("backups", { recursive: true });
  const report = `backups/sync-vwu-r26-sem1-${apply ? "apply" : "dryrun"}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(report, JSON.stringify({ removals: removals.map((r) => ({ department: r.dept.code, subjectId: r.a.subjectId, departmentId: r.dept.id, code: r.a.subjectCode, name: r.a.subjectName, blockers: r.blockers, review: r.review })), renames, missing }, null, 2));
  console.log(`\nReport: ${report}`);
  if (!apply) return;

  if (removals.length !== EXPECTED_REMOVALS && removals.length !== 0) throw new Error(`Found ${removals.length} removals, expected ${EXPECTED_REMOVALS}. The data has changed; nothing written.`);
  const instances = new SubjectInstanceService(db);
  for (const r of ready) {
    await instances.unassignSubjectInstance(COLLEGE, r.a.subjectId, r.dept.id, SEMESTER);
    await writeAuditLogSafe(db, COLLEGE, { action: "SUBJECT_UNASSIGNED", performedBy: ACTOR.uid, performedByName: ACTOR.name, targetId: r.a.subjectId, details: { departmentId: r.dept.id, semester: SEMESTER } });
  }
  console.log(`Removed ${ready.length} branch assignments.`);
  for (const r of renames) {
    const started = await master.beginRename({ collegeId: COLLEGE, id: r.id, name: r.to, code: r.code, actor: ACTOR });
    if (started.preview) throw new Error("Expected a rename job.");
    let job = await runRenameJob(db, COLLEGE, started.jobId);
    while (job.status !== "DONE") job = await runRenameJob(db, COLLEGE, started.jobId);
    console.log(`Renamed ${r.code} (job ${started.jobId}, ${job.stepIndex}/${RENAME_STEPS.length} steps):`, job.updated);
  }
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
