/**
 * Student attendance TALLY (src/lib/studentAttendance/dayTally.ts) - plan, backfill and check before switching the
 * student attendance views onto it (ATTENDANCE_TALLY=on).
 *
 * Why: a student's own attendance (Student > Attendance, the student home, mentoring) otherwise reads EVERY class
 * session of the student's whole department for the semester on each cache miss - hundreds to thousands of reads per
 * view. The tally keeps, per student per month, held / attended per subject per day, updated inside the same save as
 * every attendance change; a student's view then reads only their own few month documents.
 *
 * Commands (run from the repo root; Firebase admin env as for every script here):
 *   node scripts/attendance-tally.mjs plan [--college=<id>] [--from=YYYY-MM-DD]
 *        read only: per college, the first SUBMITTED session date (or --from), how many days / sessions a
 *        backfill covers, and whether the tally is marked ready yet.
 *   node scripts/attendance-tally.mjs backfill --from=YYYY-MM-DD [--to=YYYY-MM-DD] [--college=<id>] [--apply]
 *        rebuilds the tally day by day through the app's own route (POST /api/cron/attendance-tally, Bearer
 *        CRON_SECRET - the SAME code the app runs), 5 days per call per college, then marks the college ready from
 *        --from (`settings/attendanceTally.readyFrom`) - only after every day is done. --to defaults to yesterday
 *        (the live saves keep today exact). Needs APP_URL (e.g. https://www.vishnupeople.in) and CRON_SECRET in the
 *        environment, and ATTENDANCE_TALLY=shadow already live in Vercel (so nothing saved meanwhile is missed).
 *        Safe to repeat: a rebuilt day OVERWRITES that day from its sessions. DRY RUN without --apply.
 *   node scripts/attendance-tally.mjs check [--college=<id>] [--sample=40]
 *        read only: for a sample of students, the tally vs a direct count from the class sessions (SUBMITTED, on the
 *        roster, On Duty neither held nor attended - the counting rule), per subject, from readyFrom to yesterday.
 *        Prints every difference; exit code 1 if any.
 */
import { init, parseArgs, banner } from "./lib/scriptKit.mjs";

const cmd = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "plan";
const { apply, opt } = parseArgs(process.argv.slice(cmd === process.argv[2] ? 3 : 2));
const { db } = init();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const istDay = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
const yesterday = istDay(new Date(Date.now() - 86_400_000));
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function collegesToRun() {
  const only = opt("college");
  if (only) {
    const s = await db.collection("colleges").doc(only).get();
    if (!s.exists) throw new Error(`No college ${only}`);
    return [{ id: s.id, name: s.data()?.name ?? s.id }];
  }
  return (await db.collection("colleges").get()).docs.map((d) => ({ id: d.id, name: d.data()?.name ?? d.id }));
}

async function readyFrom(collegeId) {
  return (await db.collection("colleges").doc(collegeId).collection("settings").doc("attendanceTally").get()).data()?.readyFrom ?? null;
}

// ── plan ─────────────────────────────────────────────────────────────────────────────────────────────────────────
async function plan() {
  const fromOpt = opt("from");
  if (fromOpt && !DATE_RE.test(fromOpt)) throw new Error("--from must be YYYY-MM-DD");
  for (const c of await collegesToRun()) {
    const snap = await db.collection("colleges").doc(c.id).collection("studentAttendance").where("status", "==", "SUBMITTED").select("date").get();
    const dates = snap.docs.map((d) => String(d.get("date") ?? "")).filter((d) => DATE_RE.test(d) && d <= yesterday);
    if (dates.length === 0) { console.log(`${c.name}: no submitted attendance - nothing to backfill`); continue; }
    const first = [...dates].sort()[0];
    const from = fromOpt ?? first;
    const inRange = dates.filter((d) => d >= from);
    const days = new Set(inRange).size;
    const tallyDocs = (await db.collection("colleges").doc(c.id).collection("studentAttendanceTally").count().get()).data().count;
    console.log(`${c.name} (${c.id})`);
    console.log(`  first submitted session: ${first}   backfill from ${from} to ${yesterday}: ${inRange.length} sessions on ${days} class days`);
    console.log(`  tally documents now: ${tallyDocs}   ready from: ${(await readyFrom(c.id)) ?? "not set"}`);
  }
  console.log(`\nNext: set ATTENDANCE_TALLY=shadow in Vercel, redeploy, then:\n  node scripts/attendance-tally.mjs backfill --from=<date above> [--college=<id>] --apply`);
}

// ── backfill ─────────────────────────────────────────────────────────────────────────────────────────────────────
async function callRoute(params) {
  const url = `${process.env.APP_URL.replace(/\/$/, "")}/api/cron/attendance-tally?${new URLSearchParams(params)}`;
  const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(body)}`);
  return body;
}

async function backfill() {
  banner(apply);
  const from = opt("from");
  const to = opt("to") ?? yesterday;
  if (!from || !DATE_RE.test(from) || !DATE_RE.test(to) || from > to) throw new Error("Give --from=YYYY-MM-DD (and optionally --to=YYYY-MM-DD, default yesterday), from <= to");
  if (to >= istDay(new Date())) throw new Error("--to must be before today (the live saves keep today exact)");
  if (apply && (!process.env.APP_URL || !process.env.CRON_SECRET)) throw new Error("Set APP_URL and CRON_SECRET in the environment first");
  const CHUNK = 5;
  for (const c of await collegesToRun()) {
    const chunks = [];
    for (let d = from; d <= to; d = addDays(d, CHUNK)) chunks.push([d, addDays(d, CHUNK - 1) > to ? to : addDays(d, CHUNK - 1)]);
    console.log(`${c.name}: ${from} .. ${to} in ${chunks.length} call(s)${apply ? "" : " (dry run)"}`);
    if (!apply) continue;
    let written = 0;
    for (const [a, b] of chunks) {
      const r = await callRoute({ from: a, to: b, collegeId: c.id });
      const n = r.written?.[c.id] ?? 0;
      written += n;
      console.log(`  ${a} .. ${b}: ${n} tally document write(s)`);
    }
    // Only now: the views may trust the tally from `from` (re-runs that one day, harmless).
    await callRoute({ date: from, collegeId: c.id, setReady: "1" });
    console.log(`  done - ${written} write(s); ready from ${from}`);
  }
  if (apply) console.log("\nNext: node scripts/attendance-tally.mjs check   (then ATTENDANCE_TALLY=on when it reports no differences)");
}

// ── check ────────────────────────────────────────────────────────────────────────────────────────────────────────
async function check() {
  const sample = Math.max(1, Number(opt("sample") ?? 40));
  let differences = 0, checked = 0;
  for (const c of await collegesToRun()) {
    const ready = await readyFrom(c.id);
    if (!ready) { console.log(`${c.name}: not backfilled yet (no readyFrom) - skipped`); continue; }
    const college = db.collection("colleges").doc(c.id);
    const months = new Set();
    for (let d = ready.slice(0, 7); d <= yesterday.slice(0, 7);) { months.add(d); const [y, m] = d.split("-").map(Number); d = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; }
    // A sample of students who have a tally month document in the range.
    const tallySnap = await college.collection("studentAttendanceTally").where("month", "==", yesterday.slice(0, 7)).select("studentId").limit(400).get();
    const ids = [...new Set(tallySnap.docs.map((d) => d.get("studentId")))].sort(() => Math.random() - 0.5).slice(0, sample);
    console.log(`${c.name}: checking ${ids.length} student(s), ${ready} .. ${yesterday}`);
    for (const studentId of ids) {
      // Tally totals per subject.
      const docs = await db.getAll(...[...months].map((m) => college.collection("studentAttendanceTally").doc(`${studentId}_${m}`)));
      const tally = new Map(); const sections = new Set();
      for (const s of docs) {
        if (!s.exists) continue;
        for (const [sec, days] of Object.entries(s.data().sections ?? {})) {
          sections.add(sec);
          for (const [date, subjects] of Object.entries(days)) {
            if (date < ready || date > yesterday) continue;
            for (const [sub, v] of Object.entries(subjects)) { const t = tally.get(sub) ?? { h: 0, a: 0 }; t.h += v.h ?? 0; t.a += v.a ?? 0; tally.set(sub, t); }
          }
        }
      }
      // Direct count from the sessions of the same sections (the counting rule).
      const direct = new Map();
      for (const sec of sections) {
        if (sec.startsWith("n_")) continue; // legacy name-keyed sessions: not checked
        const ss = await college.collection("studentAttendance").where("sectionId", "==", sec).where("status", "==", "SUBMITTED").where("date", ">=", ready).where("date", "<=", yesterday).get();
        for (const d of ss.docs) {
          const e = (d.get("entries") ?? []).find((x) => x.studentId === studentId);
          if (!e || e.status === "ON_DUTY") continue;
          const sub = d.get("subjectId"); const t = direct.get(sub) ?? { h: 0, a: 0 };
          t.h += 1; if (e.status === "PRESENT") t.a += 1; direct.set(sub, t);
        }
      }
      checked += 1;
      for (const sub of new Set([...tally.keys(), ...direct.keys()])) {
        const t = tally.get(sub) ?? { h: 0, a: 0 }, x = direct.get(sub) ?? { h: 0, a: 0 };
        if (t.h !== x.h || t.a !== x.a) { differences += 1; console.log(`  DIFFERENT ${studentId} subject ${sub}: tally ${t.a}/${t.h}, sessions ${x.a}/${x.h}`); }
      }
    }
  }
  console.log(`\n${checked} student(s) checked, ${differences} difference(s).${differences ? " Re-run the backfill for the days involved, then check again." : " The tally matches - ATTENDANCE_TALLY=on is safe."}`);
  if (differences) process.exitCode = 1;
}

if (cmd === "plan") await plan();
else if (cmd === "backfill") await backfill();
else if (cmd === "check") await check();
else { console.error(`Unknown command "${cmd}" - use plan, backfill or check`); process.exitCode = 1; }
