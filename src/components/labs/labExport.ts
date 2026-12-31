import { downloadMultiTableXlsx, type MultiTableExport } from "@/lib/attendance/tableExport";
import { renderMultiHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { buildReportPdfHtml, reportCell, type ReportCollege } from "@/lib/timetable/reportPdf";
import { escapeHtml } from "@/lib/timetable/facultyTimetablePdf";
import { DAY_LABELS, type DayOfWeek } from "@/types";
import type { LabScheduleRow, PeriodBandDto } from "@/components/labs/labsApi";
import { entriesInBand, isClashCell, labTitle, staffLine, unplacedEntries } from "@/components/labs/labScheduleModel";

// The lab timetable as a file: the same grid as the screen (days down, period times across), one per lab.

export interface LabGrid {
  title: string;
  department: string;
  staff: string;
  headers: string[];
  /** One row per day; each cell is the lines printed in it. */
  rows: { day: string; cells: string[][] }[];
  notes: string[];
}

export function labGrid(row: LabScheduleRow, bands: readonly PeriodBandDto[], days: readonly DayOfWeek[]): LabGrid {
  const unplaced = unplacedEntries(row.entries);
  return {
    title: labTitle(row),
    department: row.lab.department,
    staff: staffLine(row),
    headers: ["Day", ...bands.map((b) => b.label)],
    rows: days.map((day) => ({
      day: DAY_LABELS[day],
      cells: bands.map((band) => {
        const cell = entriesInBand(row.entries, day, band);
        if (cell.length === 0) return ["Free"];
        const lines = cell.map((e) => [e.sectionName, e.subjectName, e.facultyName, e.labBatch].filter(Boolean).join(" - "));
        return isClashCell(cell) ? [...lines, "(Clash)"] : lines;
      }),
    })),
    notes: unplaced.length === 0 ? [] : [
      `Not on the grid (no period timing): ${unplaced.map((e) => `${e.sectionName} ${DAY_LABELS[e.day as DayOfWeek] ?? e.day} period ${e.periodNumber}`).join("; ")}.`,
    ],
  };
}

const fileName = (grids: readonly LabGrid[]) =>
  `Lab-Timetable-${grids.length === 1 ? grids[0].title : "All"}`.replace(/[^A-Za-z0-9]+/g, "-").replace(/-+$/, "");

export function labWorkbook(grids: readonly LabGrid[], college?: ReportCollege): MultiTableExport {
  return {
    title: "Lab Timetable",
    college,
    landscape: true,
    sheetName: "Lab Timetable",
    sections: grids.map((g) => ({
      heading: g.title,
      metaLines: [["Department", g.department], ...(g.staff ? [["Lab Staff", g.staff] as [string, string]] : [])],
      headers: g.headers,
      rows: g.rows.map((r) => [r.day, ...r.cells.map((c) => c.join("\n"))]),
      notes: g.notes,
    })),
  };
}

export function labPdfHtml(grid: LabGrid, college?: ReportCollege): string {
  const cell = (lines: string[]) => `<td class="cell"><div class="fx">${lines.map((l) => `<div>${escapeHtml(l)}</div>`).join("")}</div></td>`;
  const table = `<table class="report"><thead><tr>${grid.headers.map((h) => reportCell(h, { head: true })).join("")}</tr></thead><tbody>${
    grid.rows.map((r) => `<tr>${reportCell(r.day, { head: true })}${r.cells.map(cell).join("")}</tr>`).join("")
  }</tbody></table>`;
  return buildReportPdfHtml({
    college,
    overTitle: grid.department,
    title: `Lab Timetable - ${grid.title}`,
    subtitle: grid.staff || undefined,
    bodyHtml: table + grid.notes.map((n) => `<p class="class-line">${escapeHtml(n)}</p>`).join(""),
    landscape: true,
  });
}

export async function downloadLabXlsx(rows: readonly LabScheduleRow[], bands: readonly PeriodBandDto[], days: readonly DayOfWeek[], college?: ReportCollege) {
  const grids = rows.map((r) => labGrid(r, bands, days));
  await downloadMultiTableXlsx(labWorkbook(grids, college), fileName(grids));
}

/** Each lab starts on its own landscape page. */
export async function downloadLabPdf(rows: readonly LabScheduleRow[], bands: readonly PeriodBandDto[], days: readonly DayOfWeek[], college?: ReportCollege) {
  const grids = rows.map((r) => labGrid(r, bands, days));
  await renderMultiHtmlToPdf(grids.map((g) => labPdfHtml(g, college)), `${fileName(grids)}.pdf`, { landscape: true });
}
