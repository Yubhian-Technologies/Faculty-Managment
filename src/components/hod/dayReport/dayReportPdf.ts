import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { cellFacultyLabel } from "@/lib/dashboard/hodDashboard";
import { buildReportPdfHtml, type ReportCollege } from "@/lib/timetable/reportPdf";
import { escapeHtml } from "@/lib/timetable/facultyTimetablePdf";
import { dayCounts } from "@/lib/dashboard/hodDayReport";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { LEAVE_TYPE_LABELS, type LeaveTypeCode } from "@/types/leave";
import { dmy } from "@/lib/utils";
import type { ClassCell } from "@/lib/dashboard/hodDashboard";
import type { DayData, RosterRow } from "./DayTab";

// HOD > Day Report > Print / PDF, A4 landscape. Every fact is printed in ONE place:
//   1. Summary tiles - counts only.
//   2. Classes - the only place for a period: subject, faculty, present / marked, how it was posted (badges),
//      NOT POSTED, and the class work recorded; each section's classes posted and attendance end its row.
//   3. Faculty - the department's own faculty: check-in / out, status, classes in these sections, leave / permission,
//      remarks (late check-in reason, early check-out). Adjustments and cover are not repeated here.
//   4. Adjustments and Cover - the only place for adjustments, swaps, leave substitutes and cover missing.
//   5. Students - per section, absent all day and on approved permission all day.
// Page breaks (lib/pdf/htmlToPdf.ts): a table splits only between rows, repeats its header row, and its heading stays
// with its first rows; continuation pages carry a slim running header, and every page "Page x of y".

const e = (v: unknown) => escapeHtml(String(v ?? ""));
const pct = (p: number | null | undefined) => (p == null ? "-" : `${p.toFixed(1)}%`);
const t12 = (t: string | null | undefined) => {
  if (!t) return "-";
  const [hh, mm] = t.split(":").map(Number);
  if (Number.isNaN(hh)) return "-";
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}`;
};
const nameKey = (n: string | null | undefined) => (n ?? "").toUpperCase().replace(/^(DR|MR|MRS|MS|PROF)\.?\s*/, "").replace(/[^A-Z]/g, "");
const leaveLabel = (code: string) => LEAVE_TYPE_LABELS[code as LeaveTypeCode] ?? code;
const halfLabel = (h: "FN" | "AN" | null) => (h === "FN" ? "forenoon" : h === "AN" ? "afternoon" : "full day");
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
  .dr-h { font-size: 10pt; font-weight: 700; margin: 10px 0 4px; padding-bottom: 2px; border-bottom: 1.5px solid #1f2937; display: flex; justify-content: space-between; align-items: baseline; }
  .dr-h small { font-size: 8pt; font-weight: 400; color: #4b5563; }
  .tiles { display: flex; gap: 6px; }
  .tile { flex: 1; min-width: 0; border: 1px solid #9ca3af; border-radius: 5px; padding: 4px 7px; }
  .tile .k { font-size: 7.3pt; color: #4b5563; text-transform: uppercase; white-space: nowrap; }
  .tile .v { font-size: 14pt; font-weight: 700; line-height: 1.15; }
  .tile .v small { font-size: 9pt; font-weight: 400; color: #4b5563; }
  .tile .s { font-size: 7.3pt; color: #374151; white-space: nowrap; overflow: hidden; }
  .tile.bad { border-color: #b91c1c; background: #fef2f2; }
  .tile.bad .v { color: #b91c1c; }
  table.g { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; border-top: 1px solid #6b7280; border-left: 1px solid #6b7280; }
  table.g th, table.g td { border-right: 1px solid #6b7280; border-bottom: 1px solid #6b7280; padding: 3px 4px; vertical-align: top; overflow-wrap: anywhere; line-height: 1.25; font-size: 7.8pt; }
  table.g th { background: #f3f4f6; font-size: 7.8pt; text-align: center; vertical-align: middle; }
  table.g th small { display: block; font-weight: 400; font-size: 6.5pt; color: #4b5563; }
  table.g td.c { text-align: center; }
  table.g td.m { vertical-align: middle; }
  .gc { font-size: 7.2pt; text-align: center; }
  .gc b { font-size: 7.8pt; }
  .gc .f { color: #374151; }
  .gc .n { font-weight: 700; }
  .gc .w { margin-top: 2px; padding-top: 2px; border-top: 1px dotted #9ca3af; font-size: 6.8pt; color: #1f2937; text-align: left; }
  .gc .w.miss { color: #b91c1c; font-weight: 700; text-align: center; }
  table.g td.np { background: #fee2e2; }
  .gc.np .n { color: #b91c1c; }
  table.g td.none { color: #9ca3af; text-align: center; vertical-align: middle; }
  .sec { font-weight: 700; vertical-align: middle !important; }
  table.g td.sum { text-align: center; vertical-align: middle; background: #fafafa; }
  .sum b { font-size: 9pt; }
  .low { color: #b91c1c; font-weight: 700; }
  .fl { display: inline-block; border: 1px solid #6b7280; border-radius: 3px; padding: 0 2px; font-size: 6.3pt; font-weight: 700; line-height: 1.3; margin: 1px 1px 0; }
  .fl.late { background: #fef3c7; } .fl.off { background: #e0e7ff; } .fl.adj { background: #d1fae5; } .fl.sub { background: #fce7f3; } .fl.ed { background: #e5e7eb; }
  .key { font-size: 7.2pt; color: #374151; margin-top: 3px; line-height: 1.35; }
  .st { display: inline-block; border-radius: 3px; padding: 0 4px; font-weight: 700; font-size: 7.2pt; }
  .st.ok { background: #dcfce7; } .st.late { background: #fef3c7; } .st.leave { background: #e0e7ff; } .st.no { background: #fee2e2; } .st.other { background: #f3f4f6; font-weight: 400; }
  .muted { color: #6b7280; }
  .ty { font-weight: 700; }
  .ty.miss { color: #b91c1c; }
  .sign { margin-top: 22px; display: flex; justify-content: space-between; font-size: 8.5pt; }
</style>`;

/** A part's heading. It is placed directly above its table, so the PDF keeps it with the table's first rows. */
const heading = (title: string, note = "") => `<div class="section-title dr-h"><span>${e(title)}</span>${note ? `<small>${e(note)}</small>` : ""}</div>`;
const none = (t: string) => `<div class="muted" style="font-size:8pt">${e(t)}</div>`;

export async function downloadDayReportPdf(d: DayData, roster: RosterRow[] | undefined, college: ReportCollege | undefined, department: string) {
  await renderHtmlToPdf(dayReportHtml(d, roster, college, department), `Day_Report_${d.date}.pdf`, { landscape: true, pageNumbers: true });
}

/** The printable page (HTML) - split out so it can be checked without a browser download. */
export function dayReportHtml(d: DayData, roster: RosterRow[] | undefined, college: ReportCollege | undefined, department: string): string {
  const c = dayCounts(d);
  const { periods, sections, cells } = d.classes;
  const cellAt = (sid: string, p: number) => cells[`${sid}|${p}`] as ClassCell | undefined;
  const held = (x: ClassCell | undefined): x is ClassCell => !!x && (x.status === "POSTED" || x.status === "OVERDUE");
  const allCells = sections.flatMap((s) => periods.map((p) => ({ s, p, x: cellAt(s.id, p) }))).filter((r): r is { s: typeof r.s; p: number; x: ClassCell } => !!r.x);
  const counted = d.students.sections.reduce((n, s) => n + s.counted, 0);
  const presentMarks = d.students.sections.reduce((n, s) => n + s.present, 0);
  const liveAdjustments = d.adjustments.filter((a) => a.status !== "CANCELLED" && a.status !== "DECLINED");
  const covers = d.onLeave.reduce((n, l) => n + l.covers.length, 0);
  const uncovered = d.onLeave.reduce((n, l) => n + l.uncovered, 0);
  const people = (roster ?? []).map((r) => ({ ...r, late: isLateCheckIn(r.checkIn, r.permittedCheckInTime, r.lateAfter) }));
  const checkedIn = people.filter((r) => r.checkIn).length;
  const lateIn = people.filter((r) => r.late).length;

  // ── 1. Summary tiles (counts only) ─────────────────────────────────────────────────────────────────────────────
  const tile = (k: string, v: string, s: string, bad = false) =>
    `<div class="tile${bad ? " bad" : ""}"><div class="k">${e(k)}</div><div class="v">${v}</div><div class="s">${e(s)}</div></div>`;
  const tiles = `<div class="tiles">
    ${tile("Classes Posted", `${c.posted}<small> of ${c.due}</small>`, c.notPosted ? `${c.notPosted} not posted` : "All posted", c.notPosted > 0)}
    ${tile("Attendance", e(pct(d.students.pct)), `${presentMarks.toLocaleString("en-IN")} of ${counted.toLocaleString("en-IN")} present`)}
    ${tile("Absent All Day", String(d.students.absentAllDay), "in every class")}
    ${tile("On Permissions", String(d.students.onDuty.length), "students, all day")}
    ${tile("Checked In", roster ? `${checkedIn}<small> of ${people.length}</small>` : "-", roster ? `${lateIn} late` : "Not loaded", lateIn > 0)}
    ${tile("On Leave", String(d.onLeave.length), `${d.permissions.length} permission${d.permissions.length === 1 ? "" : "s"}`)}
    ${tile("Adjustments", String(liveAdjustments.length + covers), uncovered ? `${uncovered} without cover` : "All covered", uncovered > 0)}
    ${tile("Late / Offline", `${c.late}<small> / ${c.offline}</small>`, c.edited ? `${c.edited} edited` : "posts")}
    ${tile("No Class Work", String(c.noClassWork), "posted without it", c.noClassWork > 0)}
  </div>`;

  // ── 2. Classes: one cell per period, everything about it ────────────────────────────────────────────────────────
  const shorts = subjectShorts(allCells.map((r) => r.x.subject));
  const timeOf = new Map<number, string>();
  const hm = (t: string) => t12(t).replace(/ [AP]M$/, "");
  for (const r of allCells) if (!timeOf.has(r.p) && r.x.start) timeOf.set(r.p, `${hm(r.x.start)}-${hm(r.x.end)}`);
  const secById = new Map(d.students.sections.map((s) => [s.sectionId, s]));
  const flagHtml = (x: ClassCell) => [
    x.flags?.late && `<span class="fl late">L</span>`, x.flags?.offline && `<span class="fl off">O</span>`,
    x.flags?.adjustedFrom && `<span class="fl adj">A</span>`, x.flags?.substituteFor && `<span class="fl sub">S</span>`,
    x.flags?.edited && `<span class="fl ed">E</span>`,
  ].filter(Boolean).join("");
  const secW = 8, sumW = 6.5, perW = (100 - secW - sumW * 2) / Math.max(1, periods.length);
  const grid = sections.length === 0 ? none("No classes were scheduled on this day.") : `<table class="g" cellspacing="0" cellpadding="0">
    <colgroup><col style="width:${secW}%">${periods.map(() => `<col style="width:${perW}%">`).join("")}<col style="width:${sumW}%"><col style="width:${sumW}%"></colgroup>
    <thead><tr><th>Section</th>${periods.map((p) => `<th>P${p}${timeOf.get(p) ? `<small>${e(timeOf.get(p))}</small>` : ""}</th>`).join("")}<th>Posted</th><th>Attendance</th></tr></thead>
    <tbody>${sections.map((s) => {
      const row = periods.map((p) => cellAt(s.id, p));
      const due = row.filter(held).length;
      const posted = row.filter((x) => x?.status === "POSTED").length;
      const st = secById.get(s.id);
      const low = st?.pct != null && st.pct < 75;
      return `<tr><td class="sec">${e(s.label)}</td>${row.map((x) => {
        if (!x) return `<td class="none">-</td>`;
        const head = `<b>${e(shorts.get(x.subject) ?? x.subject)}</b><div class="f">${e(cellFacultyLabel(x))}</div>`;
        if (x.status === "POSTED") {
          const pp = x.total ? Math.round(((x.present ?? 0) / x.total) * 100) : null;
          const work = x.classWork?.trim() ? `<div class="w">${e(x.classWork)}</div>` : `<div class="w miss">No class work</div>`;
          return `<td class="gc">${head}<div class="n">${x.present ?? 0}/${x.total ?? 0}${pp != null ? ` · ${pp}%` : ""}</div>${flagHtml(x) ? `<div>${flagHtml(x)}</div>` : ""}${work}</td>`;
        }
        if (x.status === "OVERDUE") return `<td class="gc np">${head}<div class="n">NOT POSTED</div></td>`;
        return `<td class="gc">${head}</td>`;
      }).join("")}
        <td class="sum${posted < due ? " low" : ""}"><b>${posted}</b>/${due}</td>
        <td class="sum${low ? " low" : ""}"><b>${e(pct(st?.pct))}</b>${low ? "<br>Below 75%" : ""}</td></tr>`;
    }).join("")}</tbody></table>
    <div class="key"><b>Present / marked · %</b>, then the class work recorded. <span class="fl late">L</span> marked late <span class="fl off">O</span> marked offline <span class="fl adj">A</span> class adjustment <span class="fl sub">S</span> leave substitute <span class="fl ed">E</span> edited by Principal / Office.
    <b>Subjects:</b> ${Array.from(shorts.entries()).filter(([n, s]) => n !== s).sort((a, b) => a[1].localeCompare(b[1])).map(([n, s]) => `${e(s)} = ${e(n)}`).join("; ")}</div>`;

  // ── 3. Faculty: the department's own faculty ───────────────────────────────────────────────────────────────────
  const classesOf = new Map<string, string[]>();
  for (const r of allCells) if (held(r.x)) {
    const k = nameKey(r.x.faculty);
    classesOf.set(k, [...(classesOf.get(k) ?? []), `P${r.p}`]);
  }
  const leaveOf = new Map(d.onLeave.map((l) => [nameKey(l.name), l]));
  const permsOf = new Map<string, typeof d.permissions>();
  for (const p of d.permissions) permsOf.set(nameKey(p.name), [...(permsOf.get(nameKey(p.name)) ?? []), p]);
  const facRows = people.slice().sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")).map((r) => {
    const k = nameKey(r.name);
    const leave = leaveOf.get(k);
    const [cls, status] = r.checkIn ? (r.late ? ["late", "Late"] : ["ok", "Present"])
      : leave || r.status === "ON_LEAVE" ? ["leave", "On Leave"]
      : r.status === "HOLIDAY" ? ["other", "Holiday"]
      : r.status === "ABSENT" ? ["no", "Absent"] : ["no", "Not Checked In"];
    const ps = (classesOf.get(k) ?? []).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    const away = [
      leave ? `${leaveLabel(leave.leaveType)}, ${halfLabel(leave.halfDay)}${leave.handoverTo ? ` - charge to ${leave.handoverTo}` : ""}` : (r.leaveTypeLabel ? r.leaveTypeLabel : ""),
      ...(permsOf.get(k) ?? []).map((p) => `Permission ${t12(p.from)} - ${t12(p.to)}: ${p.reason} (${p.statusLabel})`),
    ].filter(Boolean);
    const remarks = [
      r.late && r.lateReason ? `Late check-in: ${r.lateReason}` : "",
      r.earlyOut ? `Left early${r.earlyOut.closingTime ? ` at ${t12(r.earlyOut.closingTime)}` : ""}: ${r.earlyOut.reason}` : "",
      !r.late && !r.earlyOut && r.remarks ? r.remarks : "",
    ].filter(Boolean);
    return `<tr><td class="m"><b>${e(r.name)}</b></td><td class="c m">${e(t12(r.checkIn))}</td><td class="c m">${e(t12(r.checkOut))}</td>
      <td class="c m"><span class="st ${cls}">${e(status)}</span></td>
      <td class="c m">${ps.length ? `<b>${ps.length}</b> <span class="muted">${e(ps.join(" "))}</span>` : `<span class="muted">-</span>`}</td>
      <td class="m">${away.length ? away.map(e).join("<br>") : `<span class="muted">-</span>`}</td>
      <td class="m">${remarks.length ? remarks.map(e).join("<br>") : `<span class="muted">-</span>`}</td></tr>`;
  });
  const facultyTable = roster === undefined ? none("Check-in was still loading when this was printed.") : facRows.length === 0 ? none("No faculty records for this day.") : `<table class="g" cellspacing="0" cellpadding="0">
    <colgroup><col style="width:20%"><col style="width:7%"><col style="width:7%"><col style="width:10%"><col style="width:11%"><col style="width:25%"><col style="width:20%"></colgroup>
    <thead><tr><th>Faculty</th><th>In</th><th>Out</th><th>Status</th><th>Classes Here</th><th>Leave / Permission</th><th>Remarks</th></tr></thead>
    <tbody>${facRows.join("")}</tbody></table>`;

  // ── 4. Adjustments and cover: the only place for them ──────────────────────────────────────────────────────────
  const moves: { p: number; sec: string; cells: string[] }[] = [];
  for (const a of liveAdjustments) for (const l of a.legs) moves.push({ p: l.period, sec: l.section, cells: [
    `<span class="ty">${a.kind === "SWAP" ? "Swap" : "Adjustment"}</span>`, e(l.fromName), e(l.toName), e(l.toSubject), e(a.reason || "-"), e(a.statusLabel)] });
  for (const l of d.onLeave) {
    const why = `${leaveLabel(l.leaveType)}, ${halfLabel(l.halfDay)}`;
    for (const cv of l.covers) moves.push({ p: cv.period, sec: cv.section, cells: cv.held
      ? [`<span class="ty">Held Without Substitute</span>`, e(l.name), e(`Posted by ${cv.substitute ?? "-"}`), e(cv.subject || "-"), e(why), "Class held"]
      : [`<span class="ty">Leave Substitute</span>`, e(l.name), e(cv.substitute ?? "-"), e(cv.subject || "-"), e(why), "Covered"] });
    for (const u of l.uncoveredPeriods) moves.push({ p: u.period, sec: u.section, cells: [
      `<span class="ty miss">COVER MISSING</span>`, e(l.name), "-", e(u.subject), e(why), `<span class="low">Not posted</span>`] });
  }
  moves.sort((a, b) => a.p - b.p || a.sec.localeCompare(b.sec));
  const movesTable = moves.length === 0 ? none("No adjustments, swaps or leave cover.") : `<table class="g" cellspacing="0" cellpadding="0">
    <colgroup><col style="width:6%"><col style="width:9%"><col style="width:13%"><col style="width:16%"><col style="width:16%"><col style="width:19%"><col style="width:13%"><col style="width:8%"></colgroup>
    <thead><tr><th>Period</th><th>Section</th><th>Type</th><th>Faculty Away</th><th>Taken By</th><th>Subject Taught</th><th>Reason</th><th>Status</th></tr></thead>
    <tbody>${moves.map((m) => `<tr><td class="c m"><b>P${m.p}</b></td><td class="c m">${e(m.sec)}</td>${m.cells.map((x, i) => `<td class="m${i === 0 || i === 5 ? " c" : ""}">${x}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

  // ── 5. Students: per section ───────────────────────────────────────────────────────────────────────────────────
  const studentSecs = Array.from(new Set([...d.students.absentees.map((x) => x.section), ...d.students.onDuty.map((x) => x.section)])).sort();
  const studentsTable = studentSecs.length === 0 ? none("Nobody was absent all day and nobody was on approved permission all day.") : `<table class="g" cellspacing="0" cellpadding="0">
    <colgroup><col style="width:10%"><col style="width:60%"><col style="width:30%"></colgroup>
    <thead><tr><th>Section</th><th>Absent All Day (Regd. No)</th><th>On Permissions (Regd. No)</th></tr></thead>
    <tbody>${studentSecs.map((s) => {
      const ab = d.students.absentees.filter((x) => x.section === s);
      const od = d.students.onDuty.filter((x) => x.section === s);
      return `<tr><td class="m"><b>${e(s)}</b></td>
        <td>${ab.length ? `<b>${ab.length}</b> - ${ab.map((x) => e(x.rollNumber || x.name)).join(", ")}` : `<span class="muted">-</span>`}</td>
        <td>${od.length ? `<b>${od.length}</b> - ${od.map((x) => `${e(x.rollNumber || x.name)} (${x.periods.map((p) => `P${p}`).join(", ")})`).join(", ")}` : `<span class="muted">-</span>`}</td></tr>`;
    }).join("")}</tbody></table>`;

  const day = new Date(`${d.date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
  const when = `${department ? `${department} · ` : ""}${day}, ${dmy(d.date)}`;
  const bodyHtml = `${STYLE}<div class="dr">
    ${heading("Summary")}${tiles}
    ${heading("Classes and Attendance", `${c.posted} of ${c.due} periods posted`)}${grid}
    ${heading("Faculty", roster ? `${checkedIn} of ${people.length} checked in · ${d.onLeave.length} on leave · ${d.permissions.length} permission${d.permissions.length === 1 ? "" : "s"}` : "")}${facultyTable}
    ${heading("Adjustments and Cover", `${moves.length} period${moves.length === 1 ? "" : "s"}${uncovered ? ` · ${uncovered} without cover` : ""}`)}${movesTable}
    ${heading("Students", `${d.students.absentees.length} absent all day · ${d.students.onDuty.length} on permissions`)}${studentsTable}
    <div class="sign"><span>Printed on ${e(dmy(new Date().toISOString().slice(0, 10)))}</span><span style="font-weight:700">Head of the Department</span></div>
  </div>`;
  return buildReportPdfHtml({ college, title: "DAY REPORT", subtitle: when, bodyHtml, landscape: true, runningHeader: `DAY REPORT · ${when}` });
}
