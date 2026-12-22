// Sets students.hosteller (true / false) from a sheet of Regd. No + Yes/No.
//   node scripts/set-hosteller-by-roll.mjs --college=<collegeId> --file=<path.xlsx|.csv> [--overwrite] [--apply]
// Dry run by default. Only fills students whose hosteller is NOT set, unless --overwrite.
// The sheet needs a column whose header contains "roll" or "regd", and one containing "hostel".
import ExcelJS from "exceljs";
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { apply, opt, flag } = parseArgs();
const collegeId = opt("college");
const file = opt("file");
if (!collegeId || !file) {
  console.error("Usage: --college=<id> --file=<path> [--overwrite] [--apply]");
  process.exit(1);
}

const cellText = (v) => String(v && typeof v === "object" ? (v.text ?? v.result ?? "") : (v ?? "")).trim();

async function readRows() {
  const wb = new ExcelJS.Workbook();
  if (file.toLowerCase().endsWith(".csv")) await wb.csv.readFile(file);
  else await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  const header = ws.getRow(1).values.map((v) => cellText(v).toLowerCase());
  const rollCol = header.findIndex((h) => /roll|regd/.test(h));
  const hostCol = header.findIndex((h) => /hostel/.test(h));
  if (rollCol < 1 || hostCol < 1) throw new Error(`Need a roll/regd column and a hosteller column; found: ${header.join(" | ")}`);
  const rows = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    rows.push({ line: n, roll: cellText(row.getCell(rollCol).value).toUpperCase(), raw: cellText(row.getCell(hostCol).value) });
  });
  return rows;
}

const yesNo = (s) => {
  const t = s.toLowerCase();
  if (["yes", "y", "true", "hosteller", "hostler"].includes(t)) return true;
  if (["no", "n", "false", "day scholar", "dayscholar"].includes(t)) return false;
  return undefined;
};

const { db } = init();
banner(apply);

const rows = await readRows();
const bad = [], seen = new Map();
for (const r of rows) {
  if (!r.roll && !r.raw) continue;
  const v = yesNo(r.raw);
  if (!r.roll || v === undefined) { bad.push(`line ${r.line}: "${r.roll}" / "${r.raw}"`); continue; }
  if (seen.has(r.roll) && seen.get(r.roll) !== v) bad.push(`line ${r.line}: ${r.roll} appears twice with different answers`);
  seen.set(r.roll, v);
}

const found = new Map(); // roll -> student doc
const rolls = [...seen.keys()];
for (let i = 0; i < rolls.length; i += 30) {
  const snap = await db.collection(`colleges/${collegeId}/students`).where("rollNumberUpper", "in", rolls.slice(i, i + 30)).get();
  snap.forEach((d) => found.set(d.data().rollNumberUpper, d));
}

const todo = [], same = [], kept = [], missing = [];
for (const [roll, v] of seen) {
  const d = found.get(roll);
  if (!d) { missing.push(roll); continue; }
  const cur = d.data().hosteller;
  if (cur === v) same.push(roll);
  else if (cur !== undefined && cur !== null && !flag("overwrite")) kept.push(`${roll} (has ${cur}, sheet says ${v})`);
  else todo.push({ ref: d.ref, roll, before: cur ?? null, after: v });
}

console.log(`Sheet rows: ${seen.size} students | will change: ${todo.length} | already right: ${same.length} | kept (already set): ${kept.length} | not found: ${missing.length} | bad rows: ${bad.length}`);
if (bad.length) console.log("\nBad rows:\n" + bad.join("\n"));
if (missing.length) console.log("\nNot found in this college:\n" + missing.join(", "));
if (kept.length) console.log("\nLeft as they are (use --overwrite to change):\n" + kept.join("\n"));

if (apply && todo.length) {
  const backup = writeBackup(`hosteller-${collegeId}`, todo.map(({ ref, roll, before, after }) => ({ path: ref.path, roll, before, after })));
  console.log(`\nBackup: ${backup}`);
  for (let i = 0; i < todo.length; i += 400) {
    const batch = db.batch();
    for (const t of todo.slice(i, i + 400)) batch.update(t.ref, { hosteller: t.after });
    await batch.commit();
  }
  console.log(`Updated ${todo.length} students.`);
}
