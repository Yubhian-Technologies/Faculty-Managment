import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { buildReportPdfHtml, reportCell, type ReportCollege } from "@/lib/timetable/reportPdf";
import { escapeHtml } from "@/lib/timetable/facultyTimetablePdf";
import { dayCounts } from "@/lib/dashboard/hodDayReport";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { LEAVE_TYPE_LABELS, type LeaveTypeCode } from "@/types/leave";
import { dmy } from "@/lib/utils";
import type { DayData, RosterRow } from "./DayTab";

// HOD > Day Report > Print / PDF: the college letterhead (buildReportPdfHtml - the same look as the timetable and
// Topics Covered reports), then the day in printable sections: summary, classes grid, attendance by section,
// adjustments and leave cover, faculty leave / permissions / check-in, absentees (grouped by section, one line each)
// and class work. Plain black-and-white tables; "NOT POSTED" and "COVER MISSING" in bold so they survive a B/W print.
//
// Page breaks (lib/pdf/htmlToPdf.ts): every heading + its table is a `.section` - kept whole on one page when it fits
// (moved to the next page instead of being cut); a table longer than a page splits only between rows and repeats its
// header row. A heading (`.section-title` / `.subheading`) is always kept with the first rows of its table, so a
// heading never sits alone at the foot of a page.

const e = (v: unknown) => escapeHtml(String(v ?? ""));
/** A numbered part of the report: its heading and content, kept together (see the note above). */
const part = (title: string, ...content: string[]) =>
  `<div class="section" style="margin-top:14px"><div class="section-title" style="font-size:10.5pt;font-weight:700;margin-bottom:5px;padding-bottom:2px;border-bottom:1.5px solid #000">${e(title)}</div>${content.join("")}</div>`;
/** A sub-part (e.g. 3.1) inside a part: its own heading kept with its own table. */
const sub = (title: string, content: string) =>
  `<div class="section" style="margin-top:8px"><div class="subheading" style="font-size:9.5pt;font-weight:700;margin-bottom:4px">${e(title)}</div>${content}</div>`;
const pct = (p: number | null | undefined) => (p == null ? "-" : `${p.toFixed(1)}%`);
const t12 = (t: string | null | undefined) => {
  if (!t) return "-";
  const [hh, mm] = t.split(":").map(Number);
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}`;
};
const table = (widths: string[], head: string[], rows: string[][], left: number[] = []) =>
  `<table class="report" cellspacing="0" cellpadding="0"><colgroup>${widths.map((w) => `<col style="width:${w}">`).join("")}</colgroup>
   <thead><tr>${head.map((x) => reportCell(x, { head: true })).join("")}</tr></thead>
   <tbody>${rows.map((r) => `<tr>${r.map((v, i) => reportCell(v, { left: left.includes(i) })).join("")}</tr>`).join("")}</tbody></table>`;
const none = (t: string) => `<div style="font-size:9pt;color:#444;margin:2px 0 4px">${e(t)}</div>`;

export async function downloadDayReportPdf(d: DayData, roster: RosterRow[] | undefined, college: ReportCollege | undefined, department: string) {
  await renderHtmlToPdf(dayReportHtml(d, roster, college, department), `Day_Report_${d.date}.pdf`);
}

/** The printable page (HTML) - split out so it can be checked without a browser download. */
export function dayReportHtml(d: DayData, roster: RosterRow[] | undefined, college: ReportCollege | undefined, department: string): string {
  const c = dayCounts(d);
  const covers = d.onLeave.reduce((n, l) => n + l.covers.length, 0);
  const uncovered = d.onLeave.reduce((n, l) => n + l.uncovered, 0);
  const counted = d.students.sections.reduce((n, s) => n + s.counted, 0);
  const presentMarks = d.students.sections.reduce((n, s) => n + s.present, 0);

  // 1. Summary strip.
  const summary = table(Array(6).fill("16.66%"),
    ["Classes Posted", "Student Attendance", "Absent All Day", "Faculty on Leave", "Adjustments", "Late / Offline"],
    [[`${c.posted} of ${c.due}${c.notPosted ? ` (${c.notPosted} not posted)` : ""}`, `${pct(d.students.pct)} (${presentMarks} of ${counted})`,
      `${d.students.absentAllDay} (${d.students.onDuty.length} on duty)`, `${d.onLeave.length}${uncovered ? ` (${uncovered} periods no cover)` : ""}`,
      `${d.adjustments.length + covers}`, `${c.late} / ${c.offline}`]]);

  // 2. Classes grid: section x period.
  const { periods, sections, cells } = d.classes;
  const flagMarks = (cell: (typeof cells)[string]) => [cell.flags?.late && "L", cell.flags?.offline && "O", cell.flags?.adjustedFrom && "A", cell.flags?.substituteFor && "S", cell.flags?.edited && "E"].filter(Boolean).join(" ");
  const secW = 11, perW = (100 - secW) / Math.max(1, periods.length);
  const grid = sections.length === 0 ? none("No classes were scheduled on this day.") : `<table class="report" cellspacing="0" cellpadding="0">
    <colgroup><col style="width:${secW}%">${periods.map(() => `<col style="width:${perW}%">`).join("")}</colgroup>
    <thead><tr>${reportCell("Section", { head: true })}${periods.map((p) => reportCell(`P${p}`, { head: true })).join("")}</tr></thead>
    <tbody>${sections.map((s) => `<tr>${reportCell(s.label)}${periods.map((p) => {
      const x = cells[`${s.id}|${p}`];
      if (!x) return `<td class="cell"><div class="fx" style="color:#888">-</div></td>`;
      const lines = [`<b>${e(x.subject)}</b>`, e(x.faculty)];
      if (x.status === "POSTED") lines.push(`${x.present ?? 0}/${x.total ?? 0}${flagMarks(x) ? ` <b>${flagMarks(x)}</b>` : ""}`);
      else if (x.status === "OVERDUE") lines.push("<b>NOT POSTED</b>");
      return `<td class="cell"${x.status === "OVERDUE" ? ' style="background:#eee"' : ""}><div class="fx" style="font-size:7.5pt;padding:2px 3px">${lines.join("<br>")}</div></td>`;
    }).join("")}</tr>`).join("")}</tbody></table>
    <div style="font-size:8pt;margin-top:3px">Present / marked. L = marked late, O = marked offline, A = class adjustment, S = leave substitute, E = edited by Principal / Office.</div>`;

  // 3. Attendance by section.
  const bySection = d.students.sections.length ? table(["28%", "18%", "18%", "18%", "18%"], ["Section", "Marks", "Present", "Attendance", "Absent All Day"],
    [...d.students.sections].sort((a, b) => a.label.localeCompare(b.label)).map((s) => [s.label, String(s.counted), String(s.present), pct(s.pct), String(s.absentAllDay)]))
    : none("No attendance was posted.");

  // 4. Adjustments and leave cover.
  const adjRows: string[][] = [];
  d.adjustments.forEach((a) => a.legs.forEach((l) => adjRows.push([`P${l.period}`, l.section, `${l.toName} takes ${l.fromName}'s period`, a.kind === "SWAP" ? "Swap" : "Adjustment", l.toSubject, a.statusLabel])));
  d.onLeave.forEach((l) => {
    l.covers.forEach((cv) => adjRows.push([`P${cv.period}`, cv.section, cv.held ? `${cv.substitute} (${l.name} on leave)` : `${cv.substitute ?? "-"} for ${l.name}`, cv.held ? "Held without substitute" : "Leave substitute", cv.subject || "-", cv.held ? "Class held" : "Covered"]));
    l.uncoveredPeriods.forEach((u) => adjRows.push([`P${u.period}`, u.section, `${l.name} on leave - no substitute, attendance not posted`, "Leave substitute", u.subject, "COVER MISSING"]));
  });
  adjRows.sort((a, b) => Number(a[0].slice(1)) - Number(b[0].slice(1)) || a[1].localeCompare(b[1]));
  const adj = adjRows.length ? table(["9%", "12%", "32%", "13%", "22%", "12%"], ["Period", "Section", "Who", "Kind", "Subject Taught", "Status"], adjRows, [2, 4])
    : none("No adjustments, swaps or leave cover.");

  // 5. Faculty: leave, permissions, check-in.
  const leave = d.onLeave.length ? table(["30%", "18%", "14%", "20%", "18%"], ["Name", "Leave", "Part", "Handover", "Classes"],
    d.onLeave.map((l) => [`${l.name}${l.isHod ? " (HOD)" : ""}`, LEAVE_TYPE_LABELS[l.leaveType as LeaveTypeCode] ?? l.leaveType, l.halfDay === "FN" ? "Forenoon" : l.halfDay === "AN" ? "Afternoon" : "Full day",
      l.handoverTo ?? "-", l.uncovered ? `${l.uncovered} without cover` : l.covers.length ? `${l.covers.length} covered` : "-"]), [0])
    : none("Nobody was on leave.");
  const perms = d.permissions.length ? table(["30%", "22%", "33%", "15%"], ["Name", "Time", "Reason", "Status"], d.permissions.map((p) => [p.name, `${t12(p.from)} - ${t12(p.to)}`, p.reason, p.statusLabel]), [0, 2])
    : none("No permissions.");
  const rosterRows = (roster ?? []).slice().sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")).map((r) => {
    const late = isLateCheckIn(r.checkIn, r.permittedCheckInTime, r.lateAfter);
    const status = r.checkIn ? (late ? "Late" : r.earlyOut ? "Early out" : "Present") : r.status === "ON_LEAVE" ? "On leave" : r.status === "HOLIDAY" ? "Holiday" : r.status === "NOT_MARKED" || r.status === "NOT_REGISTERED" ? "Not checked in" : "Absent";
    const note = late && r.lateReason ? r.lateReason : r.earlyOut ? `Left ${r.earlyOut.closingTime ? t12(r.earlyOut.closingTime) : "early"}: ${r.earlyOut.reason}` : r.remarks ?? "";
    return [r.name ?? "", t12(r.checkIn), t12(r.checkOut), status, note];
  });
  const checkIn = roster === undefined ? none("Check-in was still loading when this was printed.") : rosterRows.length
    ? table(["30%", "12%", "12%", "16%", "30%"], ["Name", "In", "Out", "Status", "Note"], rosterRows, [0, 4]) : none("No check-in records.");

  // 6. Students absent all day / on duty: one line per section.
  const grouped = <T extends { section: string; rollNumber: string; name: string }>(list: T[], extra: (x: T) => string) => {
    const by = new Map<string, T[]>();
    for (const x of list) by.set(x.section, [...(by.get(x.section) ?? []), x]);
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([s, xs]) => [`${s} (${xs.length})`, xs.map((x) => `${x.rollNumber} ${x.name}${extra(x)}`).join(", ")]);
  };
  const absent = d.students.absentees.length ? table(["16%", "84%"], ["Section", "Students absent all day"], grouped(d.students.absentees, () => ""), [1]) : none("Nobody was absent all day.");
  const duty = d.students.onDuty.length ? table(["16%", "84%"], ["Section", "Students on duty"], grouped(d.students.onDuty, (x) => ` (${x.periods.map((p) => `P${p}`).join(",")})`), [1]) : "";

  // 7. Class work.
  const work: string[][] = [];
  for (const s of sections) for (const p of periods) {
    const x = cells[`${s.id}|${p}`];
    if (!x || (x.status !== "POSTED" && x.status !== "OVERDUE")) continue;
    work.push([s.label, `P${p}`, x.subject, x.faculty, x.classWork || (x.status === "OVERDUE" ? "Not recorded - attendance not posted" : "Not recorded")]);
  }
  const classWork = work.length ? table(["11%", "9%", "19%", "17%", "44%"], ["Section", "Period", "Subject", "Faculty", "Class Work Recorded"], work, [2, 3, 4]) : none("No classes.");

  const day = new Date(`${d.date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
  const bodyHtml = [
    part("1. Summary", summary),
    part("2. Classes and Attendance", grid),
    part("3. Students",
      sub("3.1 Attendance by Section", bySection),
      sub("3.2 Students Absent All Day", absent),
      duty ? sub("3.3 Students on Duty", duty) : ""),
    part("4. Adjustments and Substitutes", adj),
    part("5. Faculty",
      sub("5.1 Faculty on Leave", leave),
      sub("5.2 Permissions", perms),
      sub("5.3 Faculty Check-In", checkIn)),
    part("6. Class Work", classWork),
    `<div class="section" style="margin-top:28px;display:flex;justify-content:space-between;font-size:9pt"><span>Printed on ${e(dmy(new Date().toISOString().slice(0, 10)))}</span><span style="font-weight:700">Head of the Department</span></div>`,
  ].join("");
  return buildReportPdfHtml({ college, title: "DAY REPORT", subtitle: `${department ? `${department} · ` : ""}${day}, ${dmy(d.date)}`, bodyHtml });
}
