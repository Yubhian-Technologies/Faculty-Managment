import { subjectAbbreviation } from "@/lib/timetable/subjectAbbreviation";
import { afterCollegeLabel, isAfterCollegePeriod } from "@/lib/timetable/afterCollegePeriods";
import type { Department, DayOfWeek, PeriodTiming, TeachingAssignment, TimetableSlot } from "@/types";
import { resolveLogoUrl } from "./logoAsset";
import { facultySpans, slotOwnSpan } from "./facultySpans";
import { resolveSignatureRows } from "./signatureAuthority";
import { collegeHeading, departmentHeading, buildFacultyClassRows, facultyClassLabel, facultyTimetableTitle } from "./timetableHeader";

// Shared by hod/teaching and panel/teaching's own "Download"/"Print" buttons -
// both pages lay a faculty member's own slots out identically and, until this
// was extracted, kept two independently-edited copies of the exact same
// PDF-building code.
//
// Laid out Day rows x Period columns, bordered the same way as a section's
// own printed timetable (sectionTimetablePdf.ts) - same page, same grid
// borders and cell spacing - so the two documents read as one family. Unlike
// a section's grid, every cell here can belong to a DIFFERENT course-year (a
// faculty's week isn't pinned to one timing), so there is no single lunch/
// break column: each cell resolves its own clock time from its own slot. The
// on-screen "Teaching Load" grid still shows a subject's chosen colour; the
// PDF never does - a colour picked for the screen means nothing to someone
// reading a printed page days later, and dropping it keeps every faculty
// member's PDF reading the same plain black-and-white way.

/** "09:00" -> "9:00 AM" - display only. */
export function formatTime12h(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

/** A subject/section/classroom name containing "&", "<" etc. would otherwise render as broken markup in the PDF. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const ROMAN_YEARS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
/** 2 -> "II" - falls back to the plain number past the table (a course longer than 8 years). */
export function romanYear(year: number): string {
  return ROMAN_YEARS[year - 1] ?? String(year);
}

const EN_DASH = "–";

export const SHORT_DAY_LABELS: Record<DayOfWeek, string> = {
  MON: "Mon",
  TUE: "Tue",
  WED: "Wed",
  THU: "Thu",
  FRI: "Fri",
  SAT: "Sat",
};

/** Approximate width in ems so each cell line is sized accurately to the column width without clipping or overflowing. */
function estimateTextEm(text: string, bold: boolean): number {
  let em = 0;
  for (const ch of text) {
    if (ch === "W" || ch === "M") em += bold ? 0.96 : 0.9;
    else if (ch === "w" || ch === "m") em += bold ? 0.78 : 0.72;
    else if (ch >= "A" && ch <= "Z") em += ch === "I" ? 0.32 : bold ? 0.74 : 0.68;
    else if ("iltfr.,:;-–| ".includes(ch)) em += 0.36;
    else em += bold ? 0.62 : 0.56;
  }
  return Math.max(1, em);
}

function fitCellTextStyle(text: string, cellWidthMm: number, opts: { maxPt: number; minPt: number; bold: boolean }): string {
  const em = estimateTextEm(text, opts.bold);
  const fitPt = (cellWidthMm * 0.92) / (em * 0.3528);
  if (fitPt >= opts.minPt) {
    const pt = Math.min(opts.maxPt, fitPt);
    return `font-size:${pt.toFixed(1)}pt;white-space:nowrap;`;
  }
  return `font-size:${opts.minPt.toFixed(1)}pt;white-space:normal;overflow-wrap:anywhere;word-break:break-word;`;
}

export interface FacultyTimetablePdfOptions {
  facultyName: string;
  departmentName?: string;
  /** e.g. "3", "2, 4" (spans more than one course-year's semester), or "—" (none configured). */
  semesterLabel: string;
  weekStart: Date;
  weekEnd: Date;
  days: DayOfWeek[];
  periods: number[];
  /** Already filtered to the "standing" set the download represents - see each page's own downloadPdf() comment for why (drops synthetic substitute_* entries and same-week-only substitution annotations). */
  slots: (TimetableSlot & { id: string })[];
  assignmentById: Map<string, TeachingAssignment>;
  periodTimeFor: (courseId: string | undefined, year: number | undefined, period: number) => PeriodTiming | undefined;
  /** Periods a lunch/short break follows, for a slot's own course-year - same as the on-screen grid, a merged cell is cut there. */
  breakAfter: (slot: TimetableSlot) => Set<number>;
  /** courseId -> Course.code (Course Catalog's short code) - falls back to the full courseName when a course isn't found (e.g. a legacy assignment). */
  courseCodeById: Map<string, string>;
  departments: Department[];
  formatDMY: (d: Date) => string;
  /** College letterhead (name, logo ...) - printed like the section timetable's. */
  college?: { name?: string; code?: string; affiliation?: string; address?: string; city?: string; phone?: string; logoUrl?: string; teachingLoadSignatureRows?: string[][] };
  /** Defaults to "Time Table : <academic year> <I|II> Sem". */
  title?: string;
}

export function buildFacultyTimetablePdfHtml(opts: FacultyTimetablePdfOptions): string {
  const { facultyName, departmentName, semesterLabel, days, periods, slots, assignmentById, periodTimeFor, breakAfter, title } = opts;

  // ── Letterhead: college :: city, affiliation, department, "Time Table : <year> <sem>", faculty ──
  const nameLine = opts.college?.name
    ? `<div class="inst-name">${escapeHtml(collegeHeading(opts.college.name, opts.college.city))}</div>`
    : "";
  const affiliationLine = opts.college?.affiliation ? `<div class="identity-line">${escapeHtml(opts.college.affiliation)}</div>` : "";
  const resolvedLogo = resolveLogoUrl(opts.college?.logoUrl);

  // Scoped to what the grid actually shows: `assignmentById` is whatever the
  // caller holds (can include non-teaching load already dropped from `slots`
  // upstream), so the summary follows the slots, not the whole map.
  const workloadAssignmentIds = new Set(slots.map((s) => s.assignmentId));
  const uniqueAssignments = Array.from(assignmentById.values()).filter((a) => workloadAssignmentIds.has(a.id));
  const resolvedDept = departmentName || Array.from(new Set(uniqueAssignments.map((a) => a.department).filter(Boolean))).join(", ");
  const deptHeading = departmentHeading(resolvedDept);
  const academicYear = slots.find((s) => s.academicYear)?.academicYear;

  const headerHtml = `
  <table class="letterhead" cellspacing="0" cellpadding="0">
    <tr>
      <td class="logo-cell"><img src="${escapeHtml(resolvedLogo)}" alt="logo"></td>
      <td class="letterhead-text">
        ${nameLine}
        ${affiliationLine}
        ${deptHeading ? `<div class="dept-line">${escapeHtml(deptHeading)}</div>` : ""}
        <div class="doc-title">${escapeHtml(title || facultyTimetableTitle(academicYear, semesterLabel))}</div>
      </td>
      <td class="logo-cell"></td>
    </tr>
  </table>
  <div class="faculty-line">Faculty: ${escapeHtml(facultyName)}</div>`;

  // ── Grid: Day rows x Period columns ─────────────────────────────────────
  // The header just names the period - a faculty's periods can come from
  // different course-years with different timings, so there's no single
  // "true" time for a whole column. Each occupied cell prints its OWN clock
  // time instead (resolved from its own slot's course/year), same as the
  // on-screen Teaching Load grid.
  const DAY_MM = 14;
  const PAGE_CONTENT_MM = 198;
  const periodMm = periods.length > 0 ? (PAGE_CONTENT_MM - DAY_MM) / periods.length : 20;
  const singleCellWidthMm = Math.max(8, periodMm - 1.6);

  const headerCells = periods
    .map((period) => {
      const label = isAfterCollegePeriod(period) ? afterCollegeLabel(period) : `Period ${period}`;
      const headStyle = fitCellTextStyle(label, singleCellWidthMm, { maxPt: 8.5, minPt: 6, bold: true });
      return `<th class="cell"><div class="fx"><div class="head-label" style="${headStyle}">${label}</div></div></th>`;
    })
    .join("");

  const bodyRows = days.map((day) => {
    // Cells merged in the class timetable editor (a lab spanning several
    // consecutive periods) print as one wide cell here too, same rule as the
    // on-screen Teaching Load grid (facultySpans) - a merge never crosses a
    // lunch/short break, and only continues while each period is flagged
    // `mergeWithNext`.
    const { spans, skipped } = facultySpans(
      periods,
      (p) => slots.filter((s) => s.day === day && s.periodNumber === p),
      breakAfter
    );
    const cells = periods.map((period, pi) => {
      if (skipped.has(pi)) return "";
      const span = spans.get(pi) ?? 1;
      const cellWidthMm = Math.max(8, periodMm * span - 1.6);
      const cellSlots = slots.filter((s) => s.day === day && s.periodNumber === period);
      if (cellSlots.length === 0) {
        return `<td class="cell"><div class="fx"><span class="empty-dash">${EN_DASH}</span></div></td>`;
      }
      const inner = cellSlots.map((slot, i) => {
        const assignment = assignmentById.get(slot.assignmentId);
        const extra = slot as { courseName?: string; sectionName?: string; shortCode?: string; substituteForName?: string };
        // The class as "III B.Tech-CSBS-A" (year, course, branch and section) and the subject acronym under it; no subject code.
        const subAcr = subjectAbbreviation(assignment?.subjectName || slot.subjectName, assignment?.shortCode || extra.shortCode);
        const classCode = facultyClassLabel({ courseName: assignment?.courseName || extra.courseName, year: assignment?.year ?? slot.year, sectionName: assignment?.sectionName || extra.sectionName, departmentName: assignment?.department || slot.department }) || "—";
        const room = slot.classroom ? `Room: ${slot.classroom}` : null;
        const sub = slot.substituteFacultyName ? `Sub: ${slot.substituteFacultyName}` : extra.substituteForName ? `For: ${extra.substituteForName}` : null;
        const time = periodTimeFor(slot.courseId, slot.year, period);
        const own = slotOwnSpan(periods, (p) => slots.filter((s) => s.day === day && s.periodNumber === p), pi, span, slot);
        const lastTime = own > 1 ? periodTimeFor(slot.courseId, slot.year, periods[pi + own - 1]) : undefined;
        const timeText = time ? `${formatTime12h(time.startTime)}${EN_DASH}${formatTime12h((lastTime ?? time).endTime)}` : "";
        const timeStyle = timeText ? fitCellTextStyle(timeText, cellWidthMm, { maxPt: 6.5, minPt: 4.8, bold: true }) : "";
        const timeLine = timeText ? `<div class="slot-time" style="${timeStyle}">${escapeHtml(timeText)}</div>` : "";
        const classStyle = fitCellTextStyle(classCode, cellWidthMm, { maxPt: 7.5, minPt: 4.8, bold: true });
        const acrStyle = subAcr ? fitCellTextStyle(subAcr, cellWidthMm, { maxPt: 7.5, minPt: 4.8, bold: true }) : "";
        return `<div class="slot"${i > 0 ? ' style="border-top:1px dashed #999;margin-top:3px;padding-top:3px;"' : ""}>
          ${timeLine}
          <div class="slot-code" style="${classStyle}">${escapeHtml(classCode)}</div>
          ${subAcr ? `<div class="slot-code" style="${acrStyle}">${escapeHtml(subAcr)}</div>` : ""}
          ${room ? `<div class="slot-note">${escapeHtml(room)}</div>` : ""}
          ${sub ? `<div class="slot-note">${escapeHtml(sub)}</div>` : ""}
        </div>`;
      }).join("");
      return `<td class="cell"${span > 1 ? ` colspan="${span}"` : ""}><div class="fx">${inner}</div></td>`;
    }).join("");
    return `<tr><th class="cell day-cell"><div class="fx">${escapeHtml(SHORT_DAY_LABELS[day] ?? day)}</div></th>${cells}</tr>`;
  }).join("");

  const gridHtml = `
  <table class="grid" cellspacing="0" cellpadding="0">
    <colgroup><col class="col-day">${periods.map(() => `<col style="width:${periodMm}mm">`).join("")}</colgroup>
    <thead><tr><th class="cell"><div class="fx">Day</div></th>${headerCells}</tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>`;

  // ── Bottom: subject list (S.No | Class | Sub Acronym | Subject Name), then the signatures ──
  const classRows = buildFacultyClassRows(slots, assignmentById.values());
  const workloadHtml = classRows.length > 0 ? `
  <table class="allocation workload" cellspacing="0" cellpadding="0">
    <colgroup><col style="width:8%"><col style="width:28%"><col style="width:16%"><col style="width:48%"></colgroup>
    <thead>
      <tr><th class="num">S.No</th><th>Class</th><th>Sub Acronym</th><th>Subject Name</th></tr>
    </thead>
    <tbody>
      ${classRows
        .map((r, i) => `<tr><td class="num">${i + 1}</td><td>${escapeHtml(r.cls)}</td><td>${escapeHtml(r.acr)}</td><td>${escapeHtml(r.name)}</td></tr>`)
        .join("")}
    </tbody>
  </table>` : "";

  const signatureHtml = resolveSignatureRows(opts.college?.teachingLoadSignatureRows, resolvedDept)
    .map(
      (row) => `
  <div class="signature-row" style="margin-top:44px;margin-bottom:6px;padding-top:0;display:flex;justify-content:space-between;align-items:flex-end;width:100%;page-break-inside:avoid;">
    ${row.map((label, i) => `<div class="signature-block" style="flex:1;text-align:${i === 0 ? "left" : i === row.length - 1 ? "right" : "center"};font-weight:700;font-size:9.5pt;">${escapeHtml(label)}</div>`).join("\n    ")}
  </div>`
    )
    .join("");

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Faculty Teaching Load & Timetable - ${escapeHtml(facultyName)}</title>
  <style>
    @page { size: A4 portrait; margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; font-size: 11px; line-height: 1.3; }
    .page { width: 210mm; margin: 0 auto; padding: 8mm 6mm 8mm; }

    .letterhead { width: 100%; border: 0; margin-bottom: 0; }
    .logo-cell { width: 26mm; vertical-align: middle; text-align: center; }
    .logo-cell img { max-width: 24mm; max-height: 24mm; object-fit: contain; }
    .letterhead-text { vertical-align: middle; text-align: center; }
    .inst-name { font-size: 13pt; font-weight: 700; overflow-wrap: anywhere; }
    .identity-line { font-size: 11pt; font-weight: 700; overflow-wrap: anywhere; }
    .dept-line { font-size: 11pt; font-weight: 700; overflow-wrap: anywhere; margin-top: 2px; }
    .doc-title { font-size: 11pt; font-weight: 700; margin-top: 2px; }
    .faculty-line { text-align: center; font-size: 11pt; font-weight: 700; margin: 16px 0 4px; }

    table.grid, table.allocation { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; border-top: 1px solid #555; border-left: 1px solid #555; margin-top: 8px; }
    .cell { border-right: 1px solid #555; border-bottom: 1px solid #555; padding: 0; text-align: center; vertical-align: middle; line-height: 1.2; overflow: hidden; overflow-wrap: anywhere; }
    .fx { display: flex; flex-direction: column; align-items: center; justify-content: center; width: 100%; min-width: 0; min-height: 30px; padding: 2px 2px; overflow: hidden; }
    .fx-left { align-items: flex-start; text-align: left; padding: 2px 6px; }
    th.cell { font-weight: 700; font-size: 8.5pt; background: #fff; }
    th.cell > .fx { min-height: 30px; }
    .head-label { font-size: 8.5pt; font-weight: 700; }

    /* Short weekday names ("Mon", "Tue", ...) fit cleanly in DAY_MM, giving period columns extra width. */
    .col-day { width: ${DAY_MM}mm; }
    th.day-cell { font-weight: 700; font-size: 8.5pt; white-space: nowrap; overflow-wrap: normal; }
    th.day-cell > .fx { min-height: 36px; padding: 2px 3px; }

    .empty-dash { color: #999; font-weight: 700; font-size: 10pt; }
    .slot { width: 100%; min-width: 0; text-align: center; }
    .slot-time { font-size: 6.5pt; font-weight: 600; color: #333; line-height: 1.2; }
    .slot-class { font-size: 6.5pt; font-weight: 700; text-transform: uppercase; color: #333; overflow-wrap: anywhere; line-height: 1.2; }
    .slot-code { font-size: 7.5pt; font-weight: 700; margin-top: 1px; overflow-wrap: anywhere; line-height: 1.2; }
    .slot-note { font-size: 6pt; color: #333; margin-top: 1px; overflow-wrap: anywhere; word-break: break-word; line-height: 1.2; }

    table.allocation { border: 0; }
    table.workload { width: 100%; table-layout: fixed; border-collapse: collapse; margin-top: 10px; font-size: 9pt; }
    table.workload th { font-weight: 700; text-align: left; padding: 2px 4px; }
    table.workload td { text-align: left; padding: 1px 4px; overflow-wrap: anywhere; line-height: 1.2; }
    table.workload th.num, table.workload td.num { text-align: center; }
  </style>
</head>
<body>
  <div class="page">
    ${headerHtml}
    ${gridHtml}
    ${workloadHtml}
    ${signatureHtml}
  </div>
</body>
</html>`;
}
