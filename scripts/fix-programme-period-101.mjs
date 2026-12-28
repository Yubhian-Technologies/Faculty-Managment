/**
 * One-time fix: Honors / Minor classes placed while an earlier build (only ever on the old `susmitha` branch) numbered
 * after-college periods 101, 102 ... The current code numbers them after each course-year's own day, so P101 showed
 * as a column of its own (and the faculty timetable PDF drew every period from 1 to 101).
 *
 * For every Honors / Minor class record with a period of 101 or above, ONE new number is chosen for the class (its
 * students' sections all mark the same period): the period right after the day's last period in Class Timings (the
 * highest among the course-years the class sits in; its own timing, or the shared year's), as the current code numbers
 * them. 101 -> that number, 102 -> the next, and so on. A REGULAR class a section already has at that number in the
 * class's semester (outside the day its timing defines) is listed as a warning: that timing or slot needs fixing. Then, with that mapping:
 *   - the class record (batch 1 and every batch)           programmeClasses/{id}
 *   - its timetable slots                                    timetableSlots (electiveGroupId = class)
 *   - its marked attendance (document id carries the period) programmeAttendance: written under the new id, old one deleted
 *   - the after-college list of each course-year involved    courseYearTimings.afterPeriods (101 -> the new number)
 * Refuses (changes nothing) when two classes need different numbers in the same course-year, when a new attendance id
 * is already taken, or when a course-year's timing can't be found.
 *
 * DRY RUN by default (prints every change); --apply writes after saving a backup.
 * Usage: node scripts/fix-programme-period-101.mjs [--college=<id>] [--apply]
 */
import { banner, init, parseArgs, writeBackup } from "./lib/scriptKit.mjs";

const LEGACY = 101;
const { apply, opt } = parseArgs();
const { db } = init();
banner(apply);

const isLegacy = (n) => Number(n) >= LEGACY;
const periodsOf = (k) => [...(k.periods ?? []), ...Object.values(k.batches ?? {}).flatMap((b) => b.periods ?? [])];
const dayLast = (t) => Math.max(Number(t?.numberOfPeriods) || 0, ...(t?.periods ?? []).map((p) => Number(p.period) || 0));

const colleges = opt("college") ? [await db.collection("colleges").doc(opt("college")).get()] : (await db.collection("colleges").get()).docs;
const plan = [];
let refused = false;
for (const c of colleges) {
  const classes = (await c.ref.collection("programmeClasses").get()).docs.filter((d) => periodsOf(d.data()).some((p) => isLegacy(p.periodNumber)));
  if (classes.length === 0) continue;
  const cname = c.get("name") ?? c.id;
  const timings = (await c.ref.collection("courseYearTimings").get()).docs.map((d) => ({ ref: d.ref, id: d.id, data: d.data() }));
  const timingOf = (courseId, year) => {
    const own = timings.find((t) => t.data.courseId === courseId && Number(t.data.year) === Number(year));
    if (own) return { timing: own, own: true };
    const sameYear = timings.filter((t) => Number(t.data.year) === Number(year));
    return sameYear.length === 1 ? { timing: sameYear[0], own: false } : null; // a shared year with one source
  };
  const numberForCourseYear = new Map(); // `${courseId}_${year}` -> chosen first number

  for (const k of classes) {
    const klass = k.data();
    const classId = klass.classId ?? k.id.split("__")[0];
    const slots = (await c.ref.collection("timetableSlots").where("electiveGroupId", "==", classId).get()).docs
      .filter((d) => Number(d.get("semester")) === Number(klass.semester) || d.get("semester") == null);
    const sectionIds = [...new Set(slots.map((d) => d.get("sectionId")))];
    const courseYears = [...new Set(slots.map((d) => `${d.get("courseId")}|${Number(d.get("year"))}`))];
    let base = 0;
    for (const cy of courseYears) {
      const [courseId, year] = cy.split("|");
      const found = timingOf(courseId, year);
      if (!found) { console.log(`REFUSED ${cname}: no timing for course ${courseId} Year ${year}`); refused = true; continue; }
      base = Math.max(base, dayLast(found.timing.data));
    }
    const first = base + 1;
    const warnings = [];
    for (const sec of sectionIds) {
      const regular = (await c.ref.collection("timetableSlots").where("sectionId", "==", sec).get()).docs.map((d) => d.data())
        .filter((s) => !s.programme && (Number(s.semester) === Number(klass.semester) || s.semester == null) && Number(s.periodNumber) >= first);
      for (const r of regular) warnings.push(`section ${r.sectionName ?? sec} has ${r.subjectName ?? "a class"} on ${r.day} P${r.periodNumber}, after the day's last period P${base}`);
    }
    const map = (n) => (isLegacy(n) ? first + (Number(n) - LEGACY) : Number(n));
    for (const cy of courseYears) {
      const was = numberForCourseYear.get(cy);
      if (was !== undefined && was !== first) { console.log(`REFUSED ${cname}: ${cy.replace("|", " Year ")} needs P${was} for one class and P${first} for another`); refused = true; }
      numberForCourseYear.set(cy, first);
    }

    const label = `${cname} | ${klass.department} Y${klass.year} Semester ${klass.semester} | ${slots[0]?.get("subjectName") ?? classId}`;
    console.log(`\n${label}\n  P101 -> P${first} (the day ends at P${base} in Class Timings)`);
    for (const w of [...new Set(warnings)]) console.log(`  WARNING: ${w}`);
    const nextClass = {
      ...(klass.periods ? { periods: klass.periods.map((p) => ({ ...p, periodNumber: map(p.periodNumber) })) } : {}),
      ...(klass.batches ? { batches: Object.fromEntries(Object.entries(klass.batches).map(([b, v]) => [b, { ...v, ...(v.periods ? { periods: v.periods.map((p) => ({ ...p, periodNumber: map(p.periodNumber) })) } : {}) }])) } : {}),
    };
    plan.push({ kind: "update", path: k.ref.path, before: klass, set: nextClass, note: "class record" });
    for (const d of slots) {
      if (!isLegacy(d.get("periodNumber"))) continue;
      plan.push({ kind: "update", path: d.ref.path, before: d.data(), set: { periodNumber: map(d.get("periodNumber")) }, note: `slot ${d.get("day")} P${d.get("periodNumber")} -> P${map(d.get("periodNumber"))} (batch ${d.get("electiveBatch") ?? "1"}, section ${d.get("sectionId")})` });
    }
    const att = await c.ref.collection("programmeAttendance").where("classId", "==", classId).get();
    for (const d of att.docs) {
      const a = d.data();
      if (!isLegacy(a.periodNumber)) continue;
      const to = map(a.periodNumber);
      const newId = d.id.replace(`_${a.date}_${a.periodNumber}`, `_${a.date}_${to}`);
      if (newId === d.id) { console.log(`REFUSED ${cname}: can't rename attendance ${d.id}`); refused = true; continue; }
      if ((await c.ref.collection("programmeAttendance").doc(newId).get()).exists) { console.log(`REFUSED ${cname}: attendance ${newId} already exists`); refused = true; continue; }
      plan.push({ kind: "move", path: d.ref.path, to: c.ref.collection("programmeAttendance").doc(newId).path, before: a, set: { periodNumber: to }, note: `attendance ${a.date} P${a.periodNumber} -> P${to} (batch ${a.batch ?? "1"})` });
    }
  }

  // Each course-year's own after-college list: a legacy number becomes the one its classes now use.
  for (const [cy, first] of numberForCourseYear) {
    const [courseId, year] = cy.split("|");
    const found = timingOf(courseId, year);
    if (!found?.own) continue;
    const t = found.timing;
    const lists = { afterPeriods: t.data.afterPeriods ?? [], afterPeriodsBySemester: t.data.afterPeriodsBySemester ?? {} };
    const fix = (list) => list.map((p) => (isLegacy(p.period) ? { ...p, period: first + (Number(p.period) - LEGACY) } : p));
    const next = { afterPeriods: fix(lists.afterPeriods), afterPeriodsBySemester: Object.fromEntries(Object.entries(lists.afterPeriodsBySemester).map(([s, l]) => [s, fix(l)])) };
    if (JSON.stringify(next) === JSON.stringify(lists)) continue;
    plan.push({ kind: "update", path: t.ref.path, before: t.data, set: next, note: `timing ${t.id}: after-college ${JSON.stringify(lists.afterPeriods.map((p) => p.period))} -> ${JSON.stringify(next.afterPeriods.map((p) => p.period))}` });
  }
}

console.log("\nChanges:");
for (const p of plan) console.log(`  ${p.kind === "move" ? "MOVE  " : "UPDATE"} ${p.note}`);
console.log(`\n${plan.length} change(s).`);
if (refused) { console.log("Refused: nothing will be written. Fix the reasons above first."); process.exit(1); }
if (!apply || plan.length === 0) process.exit(0);

console.log("Backup:", writeBackup("fix-programme-period-101", plan.map((p) => ({ path: p.path, to: p.to ?? null, before: p.before }))));
let n = 0;
for (const p of plan) {
  if (p.kind === "update") await db.doc(p.path).update({ ...p.set, updatedAt: new Date() });
  else {
    const batch = db.batch();
    batch.set(db.doc(p.to), { ...p.before, ...p.set, updatedAt: new Date() });
    batch.delete(db.doc(p.path));
    await batch.commit();
  }
  n++;
}
// Stored section copies (lib/students/sectionWeekStore.ts) are used while their version matches: raise it, as the app does.
const { FieldValue } = await import("firebase-admin/firestore");
for (const id of [...new Set(plan.map((p) => p.path.split("/")[1]))]) await db.collection("colleges").doc(id).collection("readModels").doc("timetableVersion").set({ version: FieldValue.increment(1) }, { merge: true });
console.log(`Applied ${n} change(s). Section copies marked out of date; faculty timetables refresh within 10 minutes.`);
process.exit(0);
