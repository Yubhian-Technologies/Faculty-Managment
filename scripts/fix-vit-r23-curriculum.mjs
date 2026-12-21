/**
 * Idempotent cleanup for VIT R23 curriculum issues (docs/audits/vit-r23-issues-for-dean-2026-12-16.md).
 *
 * Scope (per user decisions on 2026-12-19):
 *   - Issue 10: Rename EEE departmentName "Electronics and Electrical Engineering" -> "Electrical and Electronics Engineering"
 *   - Issue 11: Delete unused R23 "ENG LAB" subject (0 references)
 *   - Issue 7: Remove the 7 empty AI&DS 1-1 assignments (0 TAs/slots/att); keep the 4 upper-semester ones
 *   - Issue 1 & 6: Create missing official R23 codes, split shared SSAs, and re-code single-dept kept subjects
 *   - Issue 2, 3, 4: Repoint wrong-code / duplicate short-code assignments (and TAs/slots/etc.) & create missing SSAs
 *   - Issue 9: Mark activity/support subjects (WNF, etc.) as NON_TEACHING / isNonTeachingLoad
 *   - Ignored: Issue 5 row 2 (23IT5T04), Issue 8 (OE-3, OE-4, PE LAB)
 *
 * Usage:
 *   node scripts/fix-vit-r23-curriculum.mjs           (dry run - writes nothing)
 *   node scripts/fix-vit-r23-curriculum.mjs --apply   (saves backup to backups/ then writes)
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { FieldValue } from "firebase-admin/firestore";
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { apply } = parseArgs();
const { db } = init();
banner(apply);

const COLLEGE_ID = "fffeab8b168a4b449dea";
const college = db.collection("colleges").doc(COLLEGE_ID);

const norm = (s = "") => String(s).trim().toLowerCase().replace(/\s+/g, " ");
const normCode = (s = "") => String(s).trim().toUpperCase();
const shaKey = (...parts) =>
  createHash("sha256").update(parts.map((p) => String(p ?? "").trim().toLowerCase()).join("|")).digest("hex").slice(0, 40);

const deptKey = (name = "") => {
  const n = name.toLowerCase();
  if (n.includes("business")) return "CS&BS";
  if (n.includes("data science")) return "AI&DS";
  if (n.includes("machine learning")) return "AI&ML";
  if (n.includes("information")) return "IT";
  if (n.includes("civil")) return "CIVIL";
  if (n.includes("mechanical")) return "ME";
  if (n.includes("electrical")) return "EEE";
  if (n.includes("electronics")) return "ECE";
  if (n.includes("computer science")) return "CSE";
  return name;
};
const semNum = (s) => {
  const m = String(s).match(/^(\d)-(\d)$/);
  return m ? (Number(m[1]) - 1) * 2 + Number(m[2]) : Number(s);
};
const semStr = (n) => `${Math.ceil(n / 2)}-${n % 2 === 0 ? 2 : 1}`;

// ---- 1. Parse official R23 list & Dean report -----------------------------------------------------------------------
const officialMd = readFileSync("r23_subjects_and_consistency_report.md", "utf8").replace(/\r/g, "").split("\n");
const officialRows = [];
{
  let dept = null, sem = null;
  for (const l of officialMd.slice(0, 960)) {
    const h2 = l.match(/^## \d+\. .*\(`([^`]+)`\)/);
    if (h2) dept = h2[1];
    const h3 = l.match(/^### (\d)-(\d) /);
    if (h3) sem = (+h3[1] - 1) * 2 + +h3[2];
    const r = l.match(/^\| \d+ \| `([^`]+)` \| (.+?) \| (.+?) \|$/);
    if (r && dept && sem) {
      const cr = r[3].trim();
      officialRows.push({ dept, sem, code: r[1].trim(), name: r[2].trim(), credits: cr === "—" || cr === "-" ? 0 : Number(cr) });
    }
  }
}
const officialByCode = new Map();
for (const o of officialRows) if (!officialByCode.has(o.code)) officialByCode.set(o.code, o);

const reportLines = readFileSync("docs/audits/vit-r23-issues-for-dean-2026-12-16.md", "utf8").replace(/\r/g, "").split("\n");
const parseSection = (n) => {
  const start = reportLines.findIndex((l) => l.startsWith(`## Issue ${n}:`));
  const end = reportLines.findIndex((l, i) => i > start && l.startsWith("## "));
  return reportLines
    .slice(start, end === -1 ? undefined : end)
    .filter((l) => /^\| \d+ \|/.test(l))
    .map((l) => l.split("|").slice(2, -1).map((c) => c.trim()));
};
const splitCodeName = (s) => {
  const i = s.indexOf(" - ");
  return i < 0 ? { code: s.trim(), name: "" } : { code: s.slice(0, i).trim(), name: s.slice(i + 3).trim() };
};

const issue2Rows = parseSection(2).map(([dept, sem, cur, off]) => ({
  dept, sem: semNum(sem), current: splitCodeName(cur), official: splitCodeName(off),
}));
const issue3Rows = parseSection(3).map(([dept, sem, code, name, credits]) => ({
  dept, sem: semNum(sem), code, name, credits: Number(credits),
}));
const issue6Rows = parseSection(6).map(([kept, subject, merged, belong]) => ({
  kept, subject, merged: merged.split(",").map((x) => x.trim()),
  belong: belong.replace(/;/g, ",").split(",").map((x) => x.trim()).filter(Boolean),
}));
const issue9Rows = parseSection(9).map(([dept, sem, code, name]) => ({
  dept, sem: semNum(sem), code, name,
}));

// ---- 2. Load live Firestore state -----------------------------------------------------------------------------------
const [subSnap, ssaSnap, deptSnap, keySnap, taSnap, slotSnap] = await Promise.all([
  college.collection("subjects").get(),
  college.collection("subjectSemesterAssignments").get(),
  college.collection("departments").get(),
  college.collection("subjectKeys").get(),
  college.collection("teachingAssignments").get(),
  college.collection("timetableSlots").get(),
]);

const deptIdToKey = new Map(deptSnap.docs.map((d) => [d.id, deptKey(d.get("name"))]));
const deptKeyToInfo = new Map();
for (const d of deptSnap.docs) {
  const k = deptKey(d.get("name"));
  if (!deptKeyToInfo.has(k)) deptKeyToInfo.set(k, { id: d.id, name: d.get("name") });
}
const deptCourseId = new Map();
for (const a of ssaSnap.docs) {
  const k = deptIdToKey.get(a.get("departmentId")) ?? deptKey(a.get("departmentName"));
  if (a.get("regulation") === "R23" && a.get("courseId") && !deptCourseId.has(k)) {
    deptCourseId.set(k, { courseId: a.get("courseId"), courseName: a.get("courseName") ?? "Bachelor of Technology" });
  }
}

const subjects = subSnap.docs.map((d) => ({ id: d.id, ref: d.ref, ...d.data() }));
const activeR23 = subjects.filter((s) => s.regulation === "R23" && s.isActive !== false && !s.mergedInto);
const activeByCode = new Map();
for (const s of activeR23) {
  const c = normCode(s.code);
  (activeByCode.get(c) ?? activeByCode.set(c, []).get(c)).push(s);
}

const ssas = ssaSnap.docs.map((d) => ({ id: d.id, ref: d.ref, ...d.data() }));
const ssaByDeptSemCode = new Map();
for (const a of ssas) {
  if (a.regulation !== "R23") continue;
  const k = deptIdToKey.get(a.departmentId) ?? deptKey(a.departmentName);
  const key = `${k}|${a.semester}|${normCode(a.subjectCode)}`;
  (ssaByDeptSemCode.get(key) ?? ssaByDeptSemCode.set(key, []).get(key)).push(a);
}

// Mutations queue: each item is { step, kind, desc, exec: async () => void }
const ops = [];
const backups = {};
const snapData = (obj) => {
  const copy = { ...obj };
  delete copy.ref;
  delete copy.id;
  return copy;
};
const addOp = (step, kind, desc, exec) => ops.push({ step, kind, desc, exec });

// Track virtual subjects created or recoded during planning so later steps know target metadata
const plannedSubjects = new Map(); // subjectId -> { id, code, name, credits, catalogId, courseId, courseName, ... }
for (const s of activeR23) plannedSubjects.set(s.id, { ...s });
const plannedCodeToId = new Map();
for (const [c, list] of activeByCode) if (list.length === 1) plannedCodeToId.set(c, list[0].id);

const movedSsaIds = new Set(); // prevent double-moving an SSA in both Issue 1/6 split and Issue 2/4 repoint

const summary = {
  issue10_eeeRename: 0,
  issue11_engLabDelete: 0,
  issue7_aids11Delete: 0,
  issue1_6_createSubject: 0,
  issue1_6_recodeSubject: 0,
  issue1_6_splitDept: 0,
  issue2_4_repoint: 0,
  issue3_createSsa: 0,
  issue9_nonTeaching: 0,
  skippedAlreadyDone: 0,
  warnings: [],
};

// Helper: repoint one SSA + its (dept, sem) teachingAssignments & timetableSlots from oldSubId to targetId
function queueSsaRepoint(step, a, targetId, desc) {
  if (movedSsaIds.has(a.id)) return;
  movedSsaIds.add(a.id);
  backups[a.ref.path] = snapData(a);

  const deptId = a.departmentId;
  const sem = a.semester;
  const matchingTas = taSnap.docs.filter(
    (t) => t.get("subjectId") === a.subjectId && t.get("departmentId") === deptId && (t.get("timetableSemester") ?? t.get("semester")) === sem,
  );
  const taIds = new Set(matchingTas.map((t) => t.id));
  const matchingSlots = slotSnap.docs.filter(
    (sl) => sl.get("subjectId") === a.subjectId && (sl.get("departmentId") === deptId || taIds.has(sl.get("assignmentId"))),
  );
  for (const t of matchingTas) backups[t.ref.path] = t.data();
  for (const sl of matchingSlots) backups[sl.ref.path] = sl.data();

  addOp(step, "REPOINT", `${desc} [TAs=${matchingTas.length}, Slots=${matchingSlots.length}]`, async (batch) => {
    const targetSub = plannedSubjects.get(targetId);
    const newSsaId = `${targetId}_${deptId}_${sem}`;
    const newSsaRef = college.collection("subjectSemesterAssignments").doc(newSsaId);
    const existingSnap = await newSsaRef.get();
    if (!existingSnap.exists) {
      const data = snapData(a);
      batch.set(newSsaRef, {
        ...data,
        subjectId: targetId,
        masterSubjectId: targetId,
        subjectCode: targetSub.code,
        subjectName: targetSub.name,
        credits: targetSub.credits ?? data.credits,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    if (a.id !== newSsaId) batch.delete(a.ref);

    for (const t of matchingTas) {
      batch.update(t.ref, {
        subjectId: targetId,
        subjectCode: targetSub.code,
        subjectName: targetSub.name,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    for (const sl of matchingSlots) {
      batch.update(sl.ref, {
        subjectId: targetId,
        subjectCode: targetSub.code,
        subjectName: targetSub.name,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  });
}

// ---- STEP A: Issue 10 (EEE departmentName fix) ----------------------------------------------------------------------
for (const a of ssas) {
  if (a.departmentName === "Electronics and Electrical Engineering") {
    summary.issue10_eeeRename++;
    backups[a.ref.path] = snapData(a);
    addOp("Issue 10", "UPDATE", `SSA ${a.id}: departmentName -> "Electrical and Electronics Engineering"`, async (batch) => {
      batch.update(a.ref, { departmentName: "Electrical and Electronics Engineering", updatedAt: FieldValue.serverTimestamp() });
    });
  }
}

// ---- STEP B: Issue 11 (Remove unused R23 ENG LAB) -------------------------------------------------------------------
const engLab = subjects.find((s) => s.id === "sub_tIzZ2SwRAfrxLnC2Dpsj_ENG_LAB" && s.regulation === "R23");
if (engLab) {
  const refCount =
    ssas.filter((a) => a.subjectId === engLab.id).length +
    taSnap.docs.filter((t) => t.get("subjectId") === engLab.id).length +
    slotSnap.docs.filter((sl) => sl.get("subjectId") === engLab.id).length;
  if (refCount > 0) {
    summary.warnings.push(`Issue 11: ENG LAB (${engLab.id}) has ${refCount} reference(s); skipping delete`);
  } else {
    summary.issue11_engLabDelete++;
    backups[engLab.ref.path] = snapData(engLab);
    const keys = keySnap.docs.filter((k) => k.get("subjectId") === engLab.id);
    for (const k of keys) backups[k.ref.path] = k.data();
    addOp("Issue 11", "DELETE", `Subject ${engLab.id} ("ENG LAB" R23) + ${keys.length} lock(s)`, async (batch) => {
      batch.delete(engLab.ref);
      for (const k of keys) batch.delete(k.ref);
    });
  }
} else {
  summary.skippedAlreadyDone++;
}

// ---- STEP C: Issue 7 (Remove 7 empty AI&DS 1-1 assignments) ---------------------------------------------------------
const ISSUE7_REMOVE = ["23BS1P06", "23CE1T01", "23BS1P01", "23BS1T03", "23ME1P01", "23BS1P03", "23BS1T01"];
for (const code of ISSUE7_REMOVE) {
  const matches = ssaByDeptSemCode.get(`AI&DS|1|${code}`) ?? [];
  for (const a of matches) {
    const tas = taSnap.docs.filter((t) => t.get("subjectId") === a.subjectId && (deptIdToKey.get(t.get("departmentId")) ?? deptKey(t.get("departmentName"))) === "AI&DS");
    const slots = slotSnap.docs.filter((sl) => sl.get("subjectId") === a.subjectId && (deptIdToKey.get(sl.get("departmentId")) ?? deptKey(sl.get("departmentName"))) === "AI&DS");
    if (tas.length > 0 || slots.length > 0) {
      summary.warnings.push(`Issue 7: AI&DS 1-1 ${code} (${a.id}) has TAs=${tas.length} Slots=${slots.length}; skipping delete`);
      continue;
    }
    summary.issue7_aids11Delete++;
    movedSsaIds.add(a.id);
    backups[a.ref.path] = snapData(a);
    addOp("Issue 7", "DELETE", `SSA ${a.id} (AI&DS 1-1 ${code} - 0 TAs, 0 slots)`, async (batch) => {
      batch.delete(a.ref);
    });
  }
}

// ---- STEP D: Issue 1 & 6 (Create + Split + Re-code) -----------------------------------------------------------------
function queueCreateSubject(kept, offCode) {
  const off = officialByCode.get(normCode(offCode));
  const newId = `sub_r23_${offCode}`;
  summary.issue1_6_createSubject++;
  plannedCodeToId.set(normCode(offCode), newId);
  const newSubData = {
    collegeId: COLLEGE_ID,
    catalogId: kept.catalogId ?? "tIzZ2SwRAfrxLnC2Dpsj",
    courseId: kept.courseId ?? "4LJxTIZ5bFepH0eP8nxr",
    courseName: kept.courseName ?? "Bachelor of Technology",
    regulation: "R23",
    category: kept.category ?? "",
    name: off.name,
    nameKey: norm(off.name),
    code: offCode,
    shortCode: kept.shortCode ?? offCode,
    hoursPerWeek: kept.hoursPerWeek ?? 0,
    lectureHours: kept.lectureHours ?? 0,
    tutorialHours: kept.tutorialHours ?? 0,
    practicalHours: kept.practicalHours ?? 0,
    credits: off.credits,
    type: kept.type ?? "THEORY",
    internalMarks: kept.internalMarks ?? 30,
    externalMarks: kept.externalMarks ?? 70,
    totalMarks: kept.totalMarks ?? 100,
    isActive: true,
  };
  plannedSubjects.set(newId, { id: newId, ...newSubData });

  addOp("Issue 1/6", "CREATE", `Subject ${newId}: ${offCode} "${off.name}" (${off.credits} cr) split from ${kept.code}`, async (batch) => {
    const ref = college.collection("subjects").doc(newId);
    batch.set(ref, { ...newSubData, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    const scope = newSubData.catalogId || newSubData.courseId;
    const keyId = shaKey(scope, "R23", offCode);
    batch.set(college.collection("subjectKeys").doc(keyId), {
      subjectId: newId,
      field: "code",
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
  return newId;
}

function queueRecodeSubject(kept, offCode, excludeSsaIds) {
  const off = officialByCode.get(normCode(offCode));
  const nextName = off?.name ?? kept.name;
  const nextCredits = off?.credits ?? kept.credits;
  summary.issue1_6_recodeSubject++;
  plannedCodeToId.set(normCode(offCode), kept.id);
  plannedCodeToId.delete(normCode(kept.code));
  plannedSubjects.set(kept.id, { ...kept, code: offCode, name: nextName, nameKey: norm(nextName), credits: nextCredits });
  backups[kept.ref.path] = snapData(kept);

  // Back up all downstream docs referencing kept.id (except those excluded by a split)
  const keptSsas = ssas.filter((a) => a.subjectId === kept.id && !excludeSsaIds.has(a.id));
  const excludedTaIds = new Set();
  for (const a of ssas) {
    if (a.subjectId === kept.id && excludeSsaIds.has(a.id)) {
      for (const t of taSnap.docs) {
        if (t.get("subjectId") === kept.id && t.get("departmentId") === a.departmentId && (t.get("timetableSemester") ?? t.get("semester")) === a.semester) {
          excludedTaIds.add(t.id);
        }
      }
    }
  }
  const keptTas = taSnap.docs.filter((t) => t.get("subjectId") === kept.id && !excludedTaIds.has(t.id));
  const keptSlots = slotSnap.docs.filter((sl) => sl.get("subjectId") === kept.id && !excludedTaIds.has(sl.get("assignmentId")));
  const oldKeyId = shaKey(kept.catalogId || kept.courseId, "R23", kept.code);
  const newKeyId = shaKey(kept.catalogId || kept.courseId, "R23", offCode);
  const oldKeyDoc = keySnap.docs.find((k) => k.id === oldKeyId);
  if (oldKeyDoc) backups[oldKeyDoc.ref.path] = oldKeyDoc.data();
  for (const a of keptSsas) backups[a.ref.path] = snapData(a);
  for (const t of keptTas) backups[t.ref.path] = t.data();
  for (const sl of keptSlots) backups[sl.ref.path] = sl.data();

  addOp("Issue 1/6", "RECODE", `Rename ${kept.id} (${kept.code}) -> ${offCode} "${nextName}" (${nextCredits} cr) [SSAs=${keptSsas.length}, TAs=${keptTas.length}, Slots=${keptSlots.length}]`, async (batch) => {
    const prev = Array.isArray(kept.previousCodes) ? kept.previousCodes.filter((c) => normCode(c) !== normCode(offCode)) : [];
    if (!prev.includes(kept.code)) prev.push(kept.code);
    batch.update(kept.ref, {
      code: offCode,
      name: nextName,
      nameKey: norm(nextName),
      credits: nextCredits,
      previousCodes: prev,
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (oldKeyDoc && oldKeyDoc.get("subjectId") === kept.id && oldKeyId !== newKeyId) {
      batch.delete(oldKeyDoc.ref);
    }
    batch.set(college.collection("subjectKeys").doc(newKeyId), {
      subjectId: kept.id,
      field: "code",
      updatedAt: FieldValue.serverTimestamp(),
    });
    for (const a of keptSsas) {
      batch.update(a.ref, { subjectCode: offCode, subjectName: nextName, credits: nextCredits, updatedAt: FieldValue.serverTimestamp() });
    }
    for (const t of keptTas) {
      batch.update(t.ref, { subjectCode: offCode, subjectName: nextName, updatedAt: FieldValue.serverTimestamp() });
    }
    for (const sl of keptSlots) {
      batch.update(sl.ref, { subjectCode: offCode, subjectName: nextName, updatedAt: FieldValue.serverTimestamp() });
    }
    // Also update any flat-subjectId history docs (studentAttendance, internalExamMarks, facultyAssignmentRequests, sectionLabBatchSettings)
    for (const colName of ["studentAttendance", "internalExamMarks", "facultyAssignmentRequests", "sectionLabBatchSettings", "subjectOutcomes", "midBankAssignments", "midQuestionBanks"]) {
      const snap = await college.collection(colName).where("subjectId", "==", kept.id).get();
      for (const d of snap.docs) {
        const patch = {};
        if ("subjectCode" in d.data()) patch.subjectCode = offCode;
        if ("subjectName" in d.data()) patch.subjectName = nextName;
        if (Object.keys(patch).length) batch.update(d.ref, patch);
      }
    }
  });
}

for (const row of issue6Rows) {
  const keptList = activeByCode.get(normCode(row.kept)) ?? [];
  if (keptList.length === 0) {
    summary.skippedAlreadyDone++;
    continue;
  }
  const kept = keptList[0];
  const keptSsas = ssas.filter((a) => a.subjectId === kept.id);

  if (officialByCode.has(normCode(row.kept))) {
    // Kept subject stays with its official code; create merged official codes & split matching SSAs
    for (const offCode of row.merged) {
      if (activeByCode.has(normCode(offCode)) || plannedCodeToId.has(normCode(offCode))) {
        summary.skippedAlreadyDone++;
        continue;
      }
      const newId = queueCreateSubject(kept, offCode);
      const offDepts = new Set(officialRows.filter((o) => o.code === offCode).map((o) => `${o.dept}|${o.sem}`));
      for (const a of keptSsas) {
        const dk = deptIdToKey.get(a.departmentId) ?? deptKey(a.departmentName);
        if (offDepts.has(`${dk}|${a.semester}`)) {
          summary.issue1_6_splitDept++;
          queueSsaRepoint("Issue 1/6", a, newId, `Split SSA ${a.id} (${dk} ${semStr(a.semester)}) -> ${offCode} (${newId})`);
        }
      }
    }
  } else if (row.merged.length === 1) {
    // Single official code (either 1 dept or EIA -> 23OE7T02): re-code in place
    queueRecodeSubject(kept, row.merged[0], new Set());
  } else {
    // QC -> 23CS7T09 (CSE) + 23AM7T03 (AI&ML)
    const [firstCode, ...restCodes] = row.merged;
    const splitSsaIds = new Set();
    for (const otherCode of restCodes) {
      const newId = queueCreateSubject(kept, otherCode);
      const offDepts = new Set(officialRows.filter((o) => o.code === otherCode).map((o) => `${o.dept}|${o.sem}`));
      for (const a of keptSsas) {
        const dk = deptIdToKey.get(a.departmentId) ?? deptKey(a.departmentName);
        if (offDepts.has(`${dk}|${a.semester}`)) {
          splitSsaIds.add(a.id);
          summary.issue1_6_splitDept++;
          queueSsaRepoint("Issue 1/6", a, newId, `Split SSA ${a.id} (${dk} ${semStr(a.semester)}) -> ${otherCode} (${newId})`);
        }
      }
    }
    queueRecodeSubject(kept, firstCode, splitSsaIds);
  }
}

// ---- STEP E: Issue 2 & 4 (Repoint wrong-code / duplicate short-code assignments) -------------------------------------
for (const r of issue2Rows) {
  const curCode = normCode(r.current.code);
  const offCode = normCode(r.official.code);
  const matches = ssaByDeptSemCode.get(`${r.dept}|${r.sem}|${curCode}`) ?? [];
  const targetId = plannedCodeToId.get(offCode);
  if (!targetId) {
    summary.warnings.push(`Issue 2: ${r.dept} ${semStr(r.sem)} ${curCode} -> ${offCode}: target subject not found`);
    continue;
  }
  for (const a of matches) {
    if (movedSsaIds.has(a.id) || a.subjectId === targetId) {
      summary.skippedAlreadyDone++;
      continue;
    }
    summary.issue2_4_repoint++;
    queueSsaRepoint("Issue 2/4", a, targetId, `${r.dept} ${semStr(r.sem)}: SSA ${a.id} (${curCode}) -> ${offCode} (${targetId})`);
  }
}

// ---- STEP F: Issue 3 (Assign missing official subjects) ---------------------------------------------------------------
for (const r of issue3Rows) {
  const existing = ssaByDeptSemCode.get(`${r.dept}|${r.sem}|${normCode(r.code)}`) ?? [];
  if (existing.length > 0) {
    summary.skippedAlreadyDone++;
    continue;
  }
  const targetId = plannedCodeToId.get(normCode(r.code));
  if (!targetId) {
    summary.warnings.push(`Issue 3: ${r.dept} ${semStr(r.sem)} ${r.code}: target subject not found`);
    continue;
  }
  summary.issue3_createSsa++;
  const deptInfo = deptKeyToInfo.get(r.dept);
  const cInfo = deptCourseId.get(r.dept) ?? { courseId: "4LJxTIZ5bFepH0eP8nxr", courseName: "Bachelor of Technology" };
  const newSsaId = `${targetId}_${deptInfo.id}_${r.sem}`;
  addOp("Issue 3", "CREATE_SSA", `${r.dept} ${semStr(r.sem)}: assign ${r.code} "${r.name}" -> ${newSsaId}`, async (batch) => {
    const targetSub = plannedSubjects.get(targetId);
    const ref = college.collection("subjectSemesterAssignments").doc(newSsaId);
    if ((await ref.get()).exists) return;
    batch.set(ref, {
      collegeId: COLLEGE_ID,
      subjectId: targetId,
      masterSubjectId: targetId,
      subjectName: targetSub.name,
      subjectCode: targetSub.code,
      shortCode: targetSub.shortCode ?? targetSub.code,
      courseId: cInfo.courseId,
      courseName: cInfo.courseName,
      academicYear: "",
      regulation: "R23",
      year: Math.ceil(r.sem / 2),
      departmentId: deptInfo.id,
      departmentName: deptInfo.name,
      semester: r.sem,
      type: targetSub.type ?? "THEORY",
      category: targetSub.category ?? "",
      lectureHours: targetSub.lectureHours ?? 0,
      tutorialHours: targetSub.tutorialHours ?? 0,
      practicalHours: targetSub.practicalHours ?? 0,
      hoursPerWeek: targetSub.hoursPerWeek ?? 0,
      totalHoursPerSemester: null,
      credits: targetSub.credits ?? r.credits,
      internalMarks: targetSub.internalMarks ?? 30,
      externalMarks: targetSub.externalMarks ?? 70,
      totalMarks: targetSub.totalMarks ?? 100,
      isCustomized: false,
      isActive: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
}

// ---- STEP G: Issue 9 (Mark activity/support subjects as NON_TEACHING) -------------------------------------------------
const issue9Codes = new Set(issue9Rows.map((r) => normCode(r.code)));
for (const s of activeR23) {
  if (!issue9Codes.has(normCode(s.code))) continue;
  if (s.type === "NON_TEACHING" && s.isNonTeachingLoad === true) {
    summary.skippedAlreadyDone++;
    continue;
  }
  summary.issue9_nonTeaching++;
  backups[s.ref.path] = snapData(s);
  const sSsas = ssas.filter((a) => a.subjectId === s.id);
  for (const a of sSsas) backups[a.ref.path] = snapData(a);
  addOp("Issue 9", "NON_TEACHING", `Subject ${s.id} (${s.code} "${s.name}") + ${sSsas.length} SSA(s) -> NON_TEACHING`, async (batch) => {
    batch.update(s.ref, { type: "NON_TEACHING", isNonTeachingLoad: true, updatedAt: FieldValue.serverTimestamp() });
    for (const a of sSsas) batch.update(a.ref, { type: "NON_TEACHING", updatedAt: FieldValue.serverTimestamp() });
  });
}

// ---- Print & Execute ------------------------------------------------------------------------------------------------
console.log("=== PLAN SUMMARY ===");
console.log(JSON.stringify(summary, null, 2));
console.log(`Total operations: ${ops.length}`);
if (summary.warnings.length) {
  console.log("WARNINGS:", summary.warnings);
  if (apply) {
    console.error("Aborting --apply due to warnings.");
    process.exit(1);
  }
}

if (!apply) {
  for (const o of ops) console.log(`  [${o.step}] ${o.kind.padEnd(10)} ${o.desc}`);
  console.log("\nDRY RUN COMPLETE - no documents were modified.");
  console.log("Backup preview keys:", Object.keys(backups).length);
  process.exit(0);
}

const backupFile = writeBackup("fix-vit-r23-curriculum", backups);
console.log("Backup saved:", backupFile, `(${Object.keys(backups).length} docs)`);

// Execute in ordered batches (each batch <= 350 writes)
let batch = db.batch();
let countInBatch = 0;
let totalApplied = 0;
const flush = async () => {
  if (countInBatch === 0) return;
  await batch.commit();
  batch = db.batch();
  countInBatch = 0;
};

// Track writes via a lightweight proxy so we never exceed Firestore's 500-op batch limit
const batchProxy = {
  set: (...args) => { batch.set(...args); countInBatch++; },
  update: (...args) => { batch.update(...args); countInBatch++; },
  delete: (...args) => { batch.delete(...args); countInBatch++; },
};

for (const o of ops) {
  await o.exec(batchProxy);
  totalApplied++;
  if (countInBatch >= 350) await flush();
}
await flush();
console.log(`APPLIED ${totalApplied} operations successfully.`);
