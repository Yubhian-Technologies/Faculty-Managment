/**
 * READ-ONLY. Lists the sections whose timetable still holds Counselling as an ORDINARY subject (a teaching assignment
 * of a subject named "Counselling" with live slots), and for each: its day / periods, who teaches it, how many
 * students have a counsellor (students.mentorUid) and whether the new Counselling period is already set up.
 * It is the checklist for moving a section to the new Counselling period: in the timetable editor remove the old
 * Counselling subject periods, then add them with the Counselling button (needs counsellors assigned first).
 * Writes nothing.
 * Usage: node scripts/audit-counselling-subject-slots.mjs [--college=<name part>,...]   (default: Vishnu Institute of Technology + Vishnu Women's University)
 */
import { init, parseArgs } from "./lib/scriptKit.mjs";

const { opt } = parseArgs();
const { db } = init();
console.log("READ-ONLY (nothing is written)\n");
const wanted = (opt("college") ?? "vishnu institute of technology,vishnu women").toLowerCase().split(",");

for (const c of (await db.collection("colleges").get()).docs) {
  const name = String(c.get("name") ?? "");
  if (!wanted.some((w) => name.toLowerCase().includes(w.trim()))) continue;
  const slots = (await c.ref.collection("timetableSlots").get()).docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((s) => /counsel|mentor/i.test(s.subjectName ?? "") && !s.kind); // Counselling / Counseling / Mentoring
  const bySection = new Map();
  for (const s of slots) bySection.set(s.sectionId, [...(bySection.get(s.sectionId) ?? []), s]);
  const cells = new Map((await c.ref.collection("counsellingPeriods").get()).docs.map((d) => [d.id, d.get("cells") ?? []]));
  console.log(`${name}: ${bySection.size} section(s) with Counselling as an ordinary subject\n`);
  for (const [sectionId, list] of bySection) {
    const sec = await c.ref.collection("sections").doc(sectionId).get();
    const s = sec.data() ?? {};
    const students = (await c.ref.collection("students").where("section", "==", s.name ?? "").get()).docs
      .map((d) => d.data())
      .filter((x) => x.department === s.department && Number(x.year) === Number(s.year) && x.status !== "DISCONTINUED" && x.status !== "GRADUATED");
    const withCounsellor = students.filter((x) => x.mentorUid).length;
    const counsellors = new Set(students.map((x) => x.mentorUid).filter(Boolean)).size;
    const where = [...new Set(list.map((x) => `${x.day} P${x.periodNumber}`))].join(", ");
    const teachers = [...new Set(list.map((x) => x.facultyName))].join(", ");
    const ready = withCounsellor === 0 ? "NO COUNSELLORS YET" : withCounsellor < students.length ? `${students.length - withCounsellor} student(s) without a counsellor` : "all students have a counsellor";
    const already = (cells.get(sectionId) ?? []).length ? `new period already set (${(cells.get(sectionId) ?? []).length})` : "new period not set";
    console.log(`  ${s.department ?? "?"} Y${s.year ?? "?"} ${s.name ?? sectionId} | old periods: ${where} | taught by: ${teachers} | ${withCounsellor}/${students.length} with ${counsellors} counsellor(s) - ${ready} | ${already}`);
  }
  console.log();
}
