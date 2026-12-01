import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { buildReportPdfHtml, type ReportCollege } from "@/lib/timetable/reportPdf";
import { escapeHtml } from "@/lib/timetable/facultyTimetablePdf";
import { dayCounts } from "@/lib/dashboard/hodDayReport";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { LEAVE_TYPE_LABELS, type LeaveTypeCode } from "@/types/leave";
import { dmy } from "@/lib/utils";
import type { ClassCell } from "@/lib/dashboard/hodDashboard";
import type { DayData, RosterRow } from "./DayTab";

// HOD > Day Report > Print / PDF, A4 landscape: the college letterhead (buildReportPdfHtml), then
//   1. a row of summary tiles,
//   2. ONE class grid - sections x periods (subject, faculty, present / marked, how it was posted) with each section's
//      classes posted, attendance and absent-all-day at the end of its row,
//   3. ONE faculty table - check-in / out, status, their classes that day, and in one Notes cell their leave and cover,
//      permission, adjustments given / taken, late marks and early check-out,
//   4. Needs Attention (not posted, cover missing, late / offline / edited posts) beside Adjustments and Cover - lists,
//   5. students absent all day / on duty - one line per section,
//   6. class work - a card per section, one line per period.
// Two tables only; the rest are lists and cards. Every colour carries a word too, so a black-and-white print still reads.
// Page breaks (lib/pdf/htmlToPdf.ts): each part is a `.section`, kept whole when it fits a page; a longer table splits
// only between rows and repeats its header row.

const e = (v: unknown) => escapeHtml(String(v ?? ""));
const pct = (p: number | null | undefined) => (p == null ? "-" : `${p.toFixed(1)}%`);
const t12 = (t: string | null | undefined) => {
  if (!t) return "-";
  const [hh, mm] = t.split(":").map(Number);
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}`;
};
const nameKey = (n: string | null | undefined) => (n ?? "").toUpperCase().replace(/^(DR|MR|MRS|MS|PROF)\.?\s*/, "").replace(/[^A-Z]/g, "");
const leaveLabel = (code: string) => LEAVE_TYPE_LABELS[code as LeaveTypeCode] ?? code;
const SMALL_WORDS = new Set(["FOR", "AND", "OF", "THE", "IN", "TO", "WITH", "ON", "A", "AN", "&", "-"]);

/** Short subject names for the grid ("Linear Algebra for Artificial Intelligence" -> "LAAI"), unique within the day. */
function subjectShorts(names: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const n of Array.from(new Set(names)).sort()) {
    const words = n.replace(/[()[\],:]/g, " ").split(/\s+/).filter((w) => w && !SMALL_WORDS.has(w.toUpperCase()));
    let s = n.length <= 12 ? n : words.map((w) => (/^[IVX]+$/.test(w) || /^\d+$/.test(w) ? w : w[0].toUpperCase())).join("");
    if (s.length < 2) s = n.slice(0, 8);
    let k = s, i = 2;
    while (used.has(k)) k = `${s}${i++}`;
    used.add(k);
    out.set(n, k);
  }
  return out;
}

const STYLE = `<style>
  .dr { font-size: 8.5pt; }
  .dr-part { margin-top: 9px; }
  .dr-h { font-size: 10pt; font-weight: 700; padding: 0 0 3px; margin-bottom: 5px; border-bottom: 1.5px solid #1f2937; display: flex; justify-content: space-between; align-items: baseline; }
  .dr-h small { font-size: 8pt; font-weight: 400; color: #4b5563; }
  .tiles { display: flex; gap: 6px; }
  .tile { flex: 1; border: 1px solid #9ca3af; border-radius: 5px; padding: 5px 7px; min-height: 46px; }
  .tile .k { font-size: 7.5pt; color: #4b5563; text-transform: uppercase; letter-spacing: .02em; }
  .tile .v { font-size: 14pt; font-weight: 700; line-height: 1.15; }
  .tile .v small { font-size: 9pt; font-weight: 400; color: #4b5563; }
  .tile .s { font-size: 7.5pt; color: #374151; }
  .tile.bad { border-color: #b91c1c; background: #fef2f2; }
  .tile.bad .v { color: #b91c1c; }
  table.g { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; border-top: 1px solid #6b7280; border-left: 1px solid #6b7280; }
  table.g th, table.g td { border-right: 1px solid #6b7280; border-bottom: 1px solid #6b7280; padding: 3px 4px; vertical-align: top; overflow-wrap: anywhere; line-height: 1.25; }
  table.g th { background: #f3f4f6; font-size: 8pt; text-align: center; vertical-align: middle; }
  table.g th small { display: block; font-weight: 400; font-size: 6.5pt; color: #4b5563; }
  .gc { font-size: 7.3pt; text-align: center; }
  .gc b { font-size: 7.8pt; }
  .gc .f { color: #374151; }
  .gc .n { font-weight: 700; }
  .gc.np { background: #fee2e2; }
  .gc.np .n { color: #b91c1c; }
  .gc.none { color: #9ca3af; vertical-align: middle; }
  .sec { font-weight: 700; font-size: 8pt; vertical-align: middle !important; }
  .sum { text-align: center; vertical-align: middle !important; font-size: 8pt; background: #fafafa; }
  .sum b { font-size: 9.5pt; }
  .low { color: #b91c1c; font-weight: 700; }
  .fl { display: inline-block; border: 1px solid #6b7280; border-radius: 3px; padding: 0 2px; font-size: 6.3pt; font-weight: 700; line-height: 1.3; margin: 0 1px; }
  .fl.late { background: #fef3c7; } .fl.off { background: #e0e7ff; } .fl.adj { background: #d1fae5; } .fl.sub { background: #fce7f3; } .fl.ed { background: #e5e7eb; }
  .key { font-size: 7.3pt; color: #374151; margin-top: 3px; line-height: 1.35; }
  .ft td { font-size: 7.8pt; }
  .st { display: inline-block; border-radius: 3px; padding: 0 4px; font-weight: 700; font-size: 7.3pt; }
  .st.ok { background: #dcfce7; } .st.late { background: #fef3c7; } .st.leave { background: #e0e7ff; } .st.no { background: #fee2e2; } .st.other { background: #f3f4f6; font-weight: 400; }
  .cols { display: flex; gap: 10px; align-items: flex-start; }
  .cols > div { flex: 1; min-width: 0; }
  ul.l { list-style: none; padding: 0; margin: 0; }
  ul.l li { padding: 2px 0 2px 9px; border-bottom: 1px dotted #d1d5db; position: relative; font-size: 7.8pt; line-height: 1.3; }
  ul.l li::before { content: ""; position: absolute; left: 0; top: 6px; width: 4px; height: 4px; border-radius: 2px; background: #6b7280; }
  ul.l li.bad::before { background: #b91c1c; }
  .muted { color: #6b7280; font-size: 8pt; }
  .cards { display: flex; flex-wrap: wrap; gap: 6px; }
  .card { width: calc(33.33% - 4px); border: 1px solid #9ca3af; border-radius: 5px; padding: 4px 6px; }
  .card .t { font-weight: 700; font-size: 8pt; border-bottom: 1px solid #e5e7eb; padding-bottom: 2px; margin-bottom: 2px; display: flex; justify-content: space-between; }
  .card .t small { font-weight: 400; color: #4b5563; }
  .card .r { font-size: 7.3pt; line-height: 1.3; padding: 1px 0; }
  .card .r b { display: inline-block; min-width: 18px; }
  .card .r.miss { color: #b91c1c; }
  .sline { font-size: 7.6pt; line-height: 1.35; padding: 2px 0; border-bottom: 1px dotted #d1d5db; }
  .sline b { display: inline-block; min-width: 78px; }
  .sign { margin-top: 22px; display: flex; justify-content: space-between; font-size: 8.5pt; }
</style>`;

const part = (title: string, note: string, body: string) =>
  `<div class="section dr-part"><div class="section-title dr-h"><span>${e(title)}</span>${note ? `<small>${e(note)}</small>` : ""}</div>${body}</div>`;

export async function downloadDayReportPdf(d: DayData, roster: RosterRow[] | undefined, college: ReportCollege | undefined, department: string) {
  await renderHtmlToPdf(dayReportHtml(d, roster, college, department), `Day_Report_${d.date}.pdf`, { landscape: true });
}

/** The printable page (HTML) - split out so it can be checked without a browser download. */
export function dayReportHtml(d: DayData, roster: RosterRow[] | undefined, college: ReportCollege | undefined, department: string): string {
  const c = dayCounts(d);
  const { periods, sections, cells } = d.classes;
  const cellAt = (sid: string, p: number) => cells[`${sid}|${p}`] as ClassCell | undefined;
  const allCells = sections.flatMap((s) => periods.map((p) => ({ s, p, x: cellAt(s.id, p) }))).filter((r): r is { s: typeof r.s; p: number; x: ClassCell } => !!r.x);
  const covers = d.onLeave.reduce((n, l) => n + l.covers.length, 0);
  const uncovered = d.onLeave.reduce((n, l) => n + l.uncovered, 0);
  const counted = d.students.sections.reduce((n, s) => n + s.counted, 0);
  const presentMarks = d.students.sections.reduce((n, s) => n + s.present, 0);
  const liveAdjustments = d.adjustments.filter((a) => a.status !== "CANCELLED" && a.status !== "DECLINED");

  // Check-in, by person.
  const people = (roster ?? []).map((r) => ({ ...r, late: isLateCheckIn(r.checkIn, r.permittedCheckInTime, r.lateAfter) }));
  const checkedIn = people.filter((r) => r.checkIn).length;
  const lateIn = people.filter((r) => r.late).length;

  // ── 1. Tiles ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const tile = (k: string, v: string, s: string, bad = false) =>
    `<div class="tile${bad ? " bad" : ""}"><div class="k">${e(k)}</div><div class="v">${v}</div><div class="s">${e(s)}</div></div>`;
  const tiles = `<div class="tiles">
    ${tile("Classes Posted", `${c.posted}<small> of ${c.due}</small>`, c.notPosted ? `${c.notPosted} not posted` : "All posted", c.notPosted > 0)}
    ${tile("Student Attendance", e(pct(d.students.pct)), `${presentMarks.toLocaleString("en-IN")} of ${counted.toLocaleString("en-IN")} marks present`)}
    ${tile("Absent All Day", String(d.students.absentAllDay), `${d.students.onDuty.length} on duty`)}
    ${tile("Faculty Checked In", roster ? `${checkedIn}<small> of ${people.length}</small>` : "-", roster ? `${lateIn} late` : "Check-in not loaded", lateIn > 0)}
    ${tile("Faculty on Leave", String(d.onLeave.length), uncovered ? `${uncovered} periods without cover` : "Every period covered", uncovered > 0)}
    ${tile("Adjustments and Cover", String(liveAdjustments.length + covers), `${liveAdjustments.length} adjustments / swaps · ${covers} leave cover`)}
    ${tile("Late / Offline Posts", `${c.late} / ${c.offline}`, c.edited ? `${c.edited} edited by Principal / Office` : "posted after the class / no internet")}
    ${tile("Class Work Missing", String(c.noClassWork), "posted without class work", c.noClassWork > 0)}
  </div>`;

  // ── 2. Class grid with the section's attendance at the end of the row ─────────────────────────────────────────────
  const shorts = subjectShorts(allCells.map((r) => r.x.subject));
  const timeOf = new Map<number, string>();
  for (const r of allCells) if (!timeOf.has(r.p) && r.x.start) timeOf.set(r.p, `${t12(r.x.start).replace(" AM", "").replace(" PM", "")}-${t12(r.x.end).replace(" AM", "").replace(" PM", "")}`);
  const secById = new Map(d.students.sections.map((s) => [s.sectionId, s]));
  const flagHtml = (x: ClassCell) => [
    x.flags?.late && `<span class="fl late">L</span>`, x.flags?.offline && `<span class="fl off">O</span>`,
    x.flags?.adjustedFrom && `<span class="fl adj">A</span>`, x.flags?.substituteFor && `<span class="fl sub">S</span>`,
    x.flags?.edited && `<span class="fl ed">E</span>`,
  ].filter(Boolean).join("");
  const secW = 9, sumW = 6.5, perW = (100 - secW - sumW * 3) / Math.max(1, periods.length);
  const grid = sections.length === 0 ? `<div class="muted">No classes were scheduled on this day.</div>` : `<table class="g" cellspacing="0" cellpadding="0">
    <colgroup><col style="width:${secW}%">${periods.map(() => `<col style="width:${perW}%">`).join("")}<col style="width:${sumW}%"><col style="width:${sumW}%"><col style="width:${sumW}%"></colgroup>
    <thead><tr><th>Section</th>${periods.map((p) => `<th>P${p}${timeOf.get(p) ? `<small>${e(timeOf.get(p))}</small>` : ""}</th>`).join("")}<th>Posted</th><th>Attendance</th><th>Absent All Day</th></tr></thead>
    <tbody>${sections.map((s) => {
      const row = periods.map((p) => cellAt(s.id, p));
      const due = row.filter((x) => x && (x.status === "POSTED" || x.status === "OVERDUE")).length;
      const posted = row.filter((x) => x?.status === "POSTED").length;
      const st = secById.get(s.id);
      return `<tr><td class="sec">${e(s.label)}</td>${row.map((x) => {
        if (!x) return `<td class="gc none">-</td>`;
        const head = `<b>${e(shorts.get(x.subject) ?? x.subject)}</b><div class="f">${e(x.faculty)}</div>`;
        if (x.status === "POSTED") {
          const pp = x.total ? Math.round(((x.present ?? 0) / x.total) * 100) : null;
          return `<td class="gc">${head}<div class="n">${x.present ?? 0}/${x.total ?? 0}${pp != null ? ` · ${pp}%` : ""}</div>${flagHtml(x) ? `<div>${flagHtml(x)}</div>` : ""}</td>`;
        }
        if (x.status === "OVERDUE") return `<td class="gc np">${head}<div class="n">NOT POSTED</div></td>`;
        return `<td class="gc">${head}</td>`;
      }).join("")}
        <td class="sum"><b>${posted}</b>/${due}</td>
        <td class="sum${st?.pct != null && st.pct < 75 ? " low" : ""}"><b>${e(pct(st?.pct))}</b>${st?.pct != null && st.pct < 75 ? "<br>Below 75%" : ""}</td>
        <td class="sum"><b>${st?.absentAllDay ?? 0}</b>${st?.students ? ` of ${st.students}` : ""}</td></tr>`;
    }).join("")}</tbody></table>
    <div class="key"><b>Present / marked · %.</b> <span class="fl late">L</span> marked late <span class="fl off">O</span> marked offline <span class="fl adj">A</span> class adjustment <span class="fl sub">S</span> leave substitute <span class="fl ed">E</span> edited by Principal / Office.
    <b>Subjects:</b> ${Array.from(shorts.entries()).filter(([n, s]) => n !== s).sort((a, b) => a[1].localeCompare(b[1])).map(([n, s]) => `${e(s)} = ${e(n)}`).join("; ")}</div>`;

  // ── 3. Faculty: one row each, every event of their day in Notes ──────────────────────────────────────────────────
  interface Fac { name: string; dept?: string; inT: string | null; outT: string | null; status: string; cls: string; due: number; posted: number; periods: string[]; notes: string[]; flagged: boolean; order: number }
  const facs = new Map<string, Fac>();
  const facOf = (name: string, dept?: string) => {
    const k = nameKey(name);
    let f = facs.get(k);
    if (!f) { f = { name, dept, inT: null, outT: null, status: "", cls: "", due: 0, posted: 0, periods: [], notes: [], flagged: false, order: 1 }; facs.set(k, f); }
    return f;
  };
  for (const r of people) {
    const f = facOf(r.name ?? "");
    f.order = 0; f.inT = r.checkIn; f.outT = r.checkOut;
    if (r.checkIn) { f.status = r.late ? "late" : "ok"; f.cls = r.late ? "Late" : "Present"; }
    else if (r.status === "ON_LEAVE") { f.status = "leave"; f.cls = "On Leave"; }
    else if (r.status === "HOLIDAY") { f.status = "other"; f.cls = "Holiday"; }
    else { f.status = "no"; f.cls = r.status === "ABSENT" ? "Absent" : "Not Checked In"; }
    if (r.late && r.lateReason) f.notes.push(`Late check-in: ${r.lateReason}`);
    if (r.earlyOut) f.notes.push(`Left early${r.earlyOut.closingTime ? ` at ${t12(r.earlyOut.closingTime)}` : ""}: ${r.earlyOut.reason}`);
  }
  for (const r of allCells) {
    if (r.x.status !== "POSTED" && r.x.status !== "OVERDUE") continue;
    const f = facOf(r.x.faculty, r.x.facultyDepartment);
    f.due++;
    if (r.x.status === "POSTED") f.posted++;
    else { f.flagged = true; f.notes.push(`P${r.p} ${r.s.label} not posted`); }
    if (r.x.flags?.late) f.notes.push(`P${r.p} ${r.s.label} marked late${r.x.flags.late.reason ? `: ${r.x.flags.late.reason}` : ""}`);
    if (!f.periods.includes(`P${r.p}`)) f.periods.push(`P${r.p}`);
  }
  for (const l of d.onLeave) {
    const f = facOf(l.name);
    if (!f.inT) { f.status = "leave"; f.cls = "On Leave"; }
    const cover = l.covers.map((cv) => `P${cv.period} ${cv.section} ${cv.held ? "held" : `by ${cv.substitute ?? "-"}`}`);
    const missing = l.uncoveredPeriods.map((u) => `P${u.period} ${u.section} NO COVER`);
    if (missing.length) f.flagged = true;
    f.notes.push(`${leaveLabel(l.leaveType)} ${l.halfDay === "FN" ? "forenoon" : l.halfDay === "AN" ? "afternoon" : "full day"}${l.handoverTo ? `, charge to ${l.handoverTo}` : ""}${cover.length || missing.length ? ` - ${[...cover, ...missing].join(", ")}` : ""}`);
  }
  for (const p of d.permissions) facOf(p.name).notes.push(`Permission ${t12(p.from)} - ${t12(p.to)} (${p.reason}) - ${p.statusLabel}`);
  for (const a of liveAdjustments) for (const l of a.legs) {
    facOf(l.fromName).notes.push(`${a.kind === "SWAP" ? "Swapped" : "Gave"} P${l.period} ${l.section} to ${l.toName}`);
    facOf(l.toName).notes.push(`Took P${l.period} ${l.section} from ${l.fromName}`);
  }
  const sortP = (ps: string[]) => ps.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const named = Array.from(facs.values()).filter((f) => f.name);
  for (const f of named) sortP(f.periods);
  // The department's own faculty (the check-in roster) are the table; faculty of other departments who taught its
  // sections (or swapped with its faculty) are a short list under it - they check in with their own department.
  const facRows = (roster ? named.filter((f) => f.order === 0) : named)
    .sort((a, b) => Number(b.flagged) - Number(a.flagged) || a.name.localeCompare(b.name));
  const others = roster ? named.filter((f) => f.order === 1).sort((a, b) => Number(b.flagged) - Number(a.flagged) || a.name.localeCompare(b.name)) : [];
  const othersList = others.length ? `<div style="font-weight:700;font-size:8.5pt;margin:6px 0 2px">Faculty of Other Departments in These Classes (${others.length})</div>
    <div class="cards" style="gap:0 10px">${others.map((f) => `<div class="sline" style="width:calc(50% - 5px)"><b style="min-width:0">${e(f.name)}</b>${f.dept ? ` <span class="muted" style="font-size:7pt">${e(f.dept)}</span>` : ""} · ${f.due ? `<span${f.posted < f.due ? ' class="low"' : ""}>${f.posted}/${f.due} posted</span> ${e(f.periods.join(" "))}` : "no class here"}${f.notes.length ? ` · ${f.notes.map((n) => e(n)).join("; ")}` : ""}</div>`).join("")}</div>` : "";
  const facultyTable = facRows.length === 0 ? `<div class="muted">No faculty records for this day.</div>${othersList}` : `<table class="g ft" cellspacing="0" cellpadding="0">
    <colgroup><col style="width:21%"><col style="width:7%"><col style="width:7%"><col style="width:11%"><col style="width:12%"><col style="width:42%"></colgroup>
    <thead><tr><th>Faculty</th><th>In</th><th>Out</th><th>Status</th><th>Posted in These Sections</th><th>Leave, Permission, Adjustments and Notes</th></tr></thead>
    <tbody>${facRows.map((f) => `<tr>
      <td><b>${e(f.name)}</b></td>
      <td style="text-align:center">${e(t12(f.inT))}</td><td style="text-align:center">${e(t12(f.outT))}</td>
      <td style="text-align:center">${f.cls ? `<span class="st ${f.status}">${e(f.cls)}</span>` : "-"}</td>
      <td style="text-align:center">${f.due ? `<b${f.posted < f.due ? ' class="low"' : ""}>${f.posted}/${f.due}</b> <span class="muted" style="font-size:7pt">${e(f.periods.join(" "))}</span>` : "-"}</td>
      <td>${f.notes.length ? f.notes.map((n) => e(n)).join("<br>") : `<span class="muted">-</span>`}</td></tr>`).join("")}</tbody></table>${othersList}`;

  // ── 4. Needs attention + adjustments / cover (lists) ─────────────────────────────────────────────────────────────
  const attention: { bad: boolean; text: string }[] = [];
  for (const r of allCells) if (r.x.status === "OVERDUE") attention.push({ bad: true, text: `NOT POSTED - P${r.p} ${r.s.label}: ${r.x.subject} (${r.x.faculty})` });
  for (const l of d.onLeave) for (const u of l.uncoveredPeriods) attention.push({ bad: true, text: `COVER MISSING - P${u.period} ${u.section}: ${u.subject} (${l.name} on leave)` });
  for (const r of allCells) {
    if (r.x.status === "POSTED" && !r.x.classWork?.trim()) attention.push({ bad: false, text: `No class work - P${r.p} ${r.s.label} (${r.x.faculty})` });
    if (r.x.flags?.edited) attention.push({ bad: false, text: `Edited by ${r.x.flags.edited.byName} - P${r.p} ${r.s.label}${r.x.flags.edited.reason ? `: ${r.x.flags.edited.reason}` : ""}` });
    if (r.x.flags?.offline) attention.push({ bad: false, text: `Marked offline at ${t12(r.x.flags.offline.markedAt?.slice(11, 16) || null)} - P${r.p} ${r.s.label} (${r.x.faculty})` });
  }
  for (const s of d.students.sections) if (s.pct != null && s.pct < 75) attention.push({ bad: true, text: `${s.label} attendance ${pct(s.pct)} - below 75%` });
  const attentionList = attention.length ? `<ul class="l">${attention.map((a) => `<li${a.bad ? ' class="bad"' : ""}>${e(a.text)}</li>`).join("")}</ul>` : `<div class="muted">Nothing needs attention - every class was posted and covered.</div>`;

  const moves: { p: number; text: string }[] = [];
  for (const a of liveAdjustments) for (const l of a.legs) moves.push({ p: l.period, text: `P${l.period} ${l.section} - ${a.kind === "SWAP" ? "Swap" : "Adjustment"}: ${l.toName} taught ${l.toSubject} in ${l.fromName}'s period${a.reason ? ` (${a.reason})` : ""} - ${a.statusLabel}` });
  for (const l of d.onLeave) for (const cv of l.covers) moves.push({ p: cv.period, text: cv.held ? `P${cv.period} ${cv.section} - ${l.name} on leave; class held, posted by ${cv.substitute ?? "-"}` : `P${cv.period} ${cv.section} - Leave substitute: ${cv.substitute ?? "-"} for ${l.name}${cv.subject ? ` (${cv.subject})` : ""}` });
  moves.sort((a, b) => a.p - b.p || a.text.localeCompare(b.text));
  const movesList = moves.length ? `<ul class="l">${moves.map((m) => `<li>${e(m.text)}</li>`).join("")}</ul>` : `<div class="muted">No adjustments, swaps or leave cover.</div>`;

  // ── 5. Students absent all day / on duty: one line per section ───────────────────────────────────────────────────
  const lines = <T extends { section: string; rollNumber: string; name: string }>(list: T[], extra: (x: T) => string) => {
    const by = new Map<string, T[]>();
    for (const x of list) by.set(x.section, [...(by.get(x.section) ?? []), x]);
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([s, xs]) => `<div class="sline"><b>${e(s)} (${xs.length})</b> ${xs.map((x) => `${e(x.rollNumber)} ${e(x.name)}${extra(x)}`).join(", ")}</div>`).join("");
  };
  const studentsBody = `<div class="cols">
    <div><div style="font-weight:700;font-size:8.5pt;margin-bottom:2px">Absent All Day (${d.students.absentees.length})</div>${d.students.absentees.length ? lines(d.students.absentees, () => "") : `<div class="muted">Nobody was absent all day.</div>`}</div>
    <div><div style="font-weight:700;font-size:8.5pt;margin-bottom:2px">On Duty (${d.students.onDuty.length})</div>${d.students.onDuty.length ? lines(d.students.onDuty, (x) => ` (${x.periods.map((p) => `P${p}`).join(", ")})`) : `<div class="muted">No students on duty.</div>`}</div>
  </div>`;

  // ── 6. Class work: a card per section ───────────────────────────────────────────────────────────────────────────
  const cards = sections.map((s) => {
    const rows = periods.map((p) => ({ p, x: cellAt(s.id, p) })).filter((r) => r.x && (r.x.status === "POSTED" || r.x.status === "OVERDUE"));
    if (rows.length === 0) return "";
    const missing = rows.filter((r) => r.x!.status === "OVERDUE" || !r.x!.classWork?.trim()).length;
    return `<div class="card"><div class="t"><span>${e(s.label)}</span><small>${missing ? `${missing} not recorded` : "All recorded"}</small></div>${rows.map(({ p, x }) => {
      const miss = x!.status === "OVERDUE" || !x!.classWork?.trim();
      return `<div class="r${miss ? " miss" : ""}"><b>P${p}</b> ${e(shorts.get(x!.subject) ?? x!.subject)} - ${miss ? (x!.status === "OVERDUE" ? "Not recorded (attendance not posted)" : "Not recorded") : e(x!.classWork)}</div>`;
    }).join("")}</div>`;
  }).join("");

  const day = new Date(`${d.date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
  const bodyHtml = `${STYLE}<div class="dr">
    ${part("Summary", "", tiles)}
    ${part("Classes and Attendance", `${c.posted} of ${c.due} periods posted`, grid)}
    ${part("Faculty", roster ? `${checkedIn} of ${people.length} checked in · ${d.onLeave.length} on leave · ${d.permissions.length} permissions` : "", facultyTable)}
    <div class="section dr-part cols">
      <div><div class="section-title dr-h"><span>Needs Attention</span><small>${attention.filter((a) => a.bad).length} serious</small></div>${attentionList}</div>
      <div><div class="section-title dr-h"><span>Adjustments and Cover</span><small>${moves.length}</small></div>${movesList}</div>
    </div>
    ${part("Students", `${d.students.absentees.length} absent all day · ${d.students.onDuty.length} on duty`, studentsBody)}
    ${cards ? part("Class Work", `${c.noClassWork} posted without class work`, `<div class="cards">${cards}</div>`) : ""}
    <div class="section sign"><span>Printed on ${e(dmy(new Date().toISOString().slice(0, 10)))}</span><span style="font-weight:700">Head of the Department</span></div>
  </div>`;
  return buildReportPdfHtml({ college, title: "DAY REPORT", subtitle: `${department ? `${department} · ` : ""}${day}, ${dmy(d.date)}`, bodyHtml, landscape: true });
}
