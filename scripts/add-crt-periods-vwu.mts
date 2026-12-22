/**
 * Adds the weekly CRT periods for VWU's ECE sections through the app's own addCrtItem (same checks, slots, audit log and
 * notification as Timetable > CRT). One person per day for a section; a day with no period given takes the LAST period of
 * the day (the course-year's number of periods); "(6)" / "(7)" names an explicit period.
 *
 *   npx tsx --env-file=.env scripts/add-crt-periods-vwu.mts             -> DRY RUN: sections, people and periods it would use
 *   npx tsx --env-file=.env scripts/add-crt-periods-vwu.mts --apply     -> writes
 *   options: --replace  (also tick "Replace the subject in the timetable")   --college=<text>
 *
 * A name that matches no faculty member, or more than one, or a section that cannot be found, is listed and SKIPPED -
 * nothing is guessed. Writes backups/add-crt-periods-vwu-<time>.json with the section ids it changed.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { getAdminDb } from "../src/lib/firebase/admin";
import { loadEffectiveTiming } from "../src/lib/college/semester";
import { addCrtItem, resolveMarker } from "../src/lib/crt/server";

const apply = process.argv.includes("--apply");
const replace = process.argv.includes("--replace");
const collegeText = (process.argv.find((a) => a.startsWith("--college="))?.slice(10) ?? "vishnu women").toLowerCase();

type Entry = { name: string; period?: number };
const PLAN: { year: number; letter: string; days: Record<string, Entry[]> }[] = [
  { year: 2, letter: "B", days: { MON: [{ name: "k hari Krishna" }], TUE: [{ name: "v Srinivasa rao" }], WED: [{ name: "p Narasimha rao" }], THU: [{ name: "Ratikanta sahoo" }], FRI: [{ name: "d girish kumar" }], SAT: [{ name: "g challa ram" }] } },
  { year: 3, letter: "A", days: { MON: [{ name: "K Ajitha Lakshmi", period: 6 }, { name: "M Prema Kumar", period: 7 }], TUE: [{ name: "P Narasimha Rao" }], WED: [{ name: "D Ramesh Varma" }], THU: [{ name: "K Swathi" }], FRI: [{ name: "M Suma Latha" }], SAT: [{ name: "T Pavani" }] } },
  { year: 3, letter: "B", days: { MON: [{ name: "MV SUBBA RAO" }], TUE: [{ name: "T Lakshmi Narayana" }], WED: [{ name: "m padmanabha raju", period: 6 }, { name: "M hema latha", period: 7 }], THU: [{ name: "MV Ganeswara Rao" }], FRI: [{ name: "T Lakshmi Narayana" }], SAT: [{ name: "K Swathi" }] } },
];

// Spelled differently in the list than on the record (joined words, initial order); confirmed by sight, not guessed by the matcher.
const ALIAS: Record<string, string> = {
  "v Srinivasa rao": "A33YFQZMULR8Pm4wOfLu", "d girish kumar": "umdYqpOzRUIHPWNhXCcE", "M Suma Latha": "sJNM89dyrzfdNpGMOG8A",
  "MV SUBBA RAO": "zI6I22YbJ9KFaX6VwCJh", "M hema latha": "RMVwmvlWlxPXYIMUftzI", "MV Ganeswara Rao": "OGzrWuPPTyQ2tknH39sr",
};
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter((t) => t && !["dr", "mr", "mrs", "ms", "prof"].includes(t));
/** Every given word equals a word of the record, or is a one-letter initial of one (each record word used once). */
function nameMatches(given: string, record: string): boolean {
  const have = tokens(record);
  return tokens(given).every((g) => {
    const i = have.findIndex((h) => h === g || (g.length === 1 && h.startsWith(g)));
    if (i < 0) return false;
    have.splice(i, 1);
    return true;
  });
}

const db = getAdminDb();
const colleges = (await db.collection("colleges").get()).docs.filter((d) => d.id.toLowerCase().includes(collegeText) || String(d.get("name") ?? "").toLowerCase().includes(collegeText));
if (colleges.length !== 1) {
  console.log(`Expected one college for "${collegeText}", found ${colleges.length}: ${colleges.map((c) => `${c.id} ${c.get("name")}`).join("; ")}`);
  process.exit(1);
}
const collegeId = colleges[0].id;
console.log(`College: ${collegeId} ${colleges[0].get("name")}\nMODE: ${apply ? "APPLY" : "DRY RUN"}${replace ? " (replace in timetable)" : ""}\n`);

const faculty = (await db.collection("colleges").doc(collegeId).collection("facultyMembers").get()).docs.map((d) => {
  const x = d.data() as { legalName?: string; displayName?: string; name?: string; status?: string; department?: string; userUid?: string };
  return { id: d.id, name: String(x.legalName ?? x.displayName ?? x.name ?? ""), alt: String(x.displayName ?? ""), status: x.status, department: x.department, hasLogin: !!x.userUid };
});
const sections = (await db.collection("colleges").doc(collegeId).collection("sections").get()).docs.map((d) => ({ id: d.id, ...(d.data() as { name: string; department: string; year: number; courseId: string }) }));

const touched: { sectionId: string; name: string; added: number }[] = [];
const problems: string[] = [];

for (const block of PLAN) {
  const label = `${block.year === 2 ? "II" : "III"} ECE-${block.letter}`;
  const cands = sections.filter((s) => Number(s.year) === block.year && /\b(ece|electronics\s*(&|and)\s*comm)/i.test(`${s.department} ${s.name}`) && new RegExp(`(^|[^a-z])${block.letter}$`, "i").test(String(s.name).trim()));
  if (cands.length !== 1) {
    problems.push(`${label}: found ${cands.length} section(s) [${cands.map((c) => `${c.id} ${c.department} / ${c.name}`).join("; ")}]`);
    continue;
  }
  const section = cands[0];
  const timing = await loadEffectiveTiming(db, collegeId, section.courseId, Number(section.year));
  const last = timing?.numberOfPeriods;
  console.log(`${label} = ${section.id} (${section.department} / ${section.name}); periods in a day: ${last ?? "unknown"}`);
  if (!last) { problems.push(`${label}: number of periods unknown`); continue; }

  let added = 0;
  for (const [day, entries] of Object.entries(block.days)) {
    for (const e of entries) {
      const period = e.period ?? last;
      const matches = faculty.filter((f) => (ALIAS[e.name] ? f.id === ALIAS[e.name] : nameMatches(e.name, f.name) || (!!f.alt && nameMatches(e.name, f.alt))) && f.status !== "RESIGNED" && f.status !== "RETIRED");
      const tag = `${label} ${day} P${period} ${e.name}`;
      if (matches.length !== 1) {
        problems.push(`${tag}: ${matches.length === 0 ? "no faculty member matches" : `several match: ${matches.map((m) => `${m.name} (${m.department})`).join("; ")}`}`);
        continue;
      }
      const m = matches[0];
      const marker = await resolveMarker(db, collegeId, "FACULTY", m.id);
      if (!marker.ok) { problems.push(`${tag} -> ${m.name}: ${marker.error}`); continue; }
      console.log(`  ${day} P${period}: ${e.name} -> ${m.name} (${m.department ?? "-"})`);
      if (!apply) continue;
      const r = await addCrtItem(db, collegeId, section.id, { day, periodNumber: period, ...marker.marker, countsForSubject: true, replacesSubjectLoad: false, replacesInTimetable: replace }, { uid: "script", name: "CRT bulk add" });
      if (r.ok) added++; else problems.push(`${tag}: ${r.error}`);
    }
  }
  if (added) touched.push({ sectionId: section.id, name: label, added });
}

if (apply && touched.length) {
  mkdirSync("backups", { recursive: true });
  const file = `backups/add-crt-periods-vwu-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(file, JSON.stringify(touched, null, 2));
  console.log(`\nSaved ${file}`);
}
console.log(problems.length ? `\nNEEDS YOUR ATTENTION (${problems.length}):\n- ${problems.join("\n- ")}` : "\nNo problems.");
