import { EXAM_HEADER_STYLE, examHeaderHTML } from "@/lib/pdf/examHeader";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import {
  cellValue,
  matrixBlocks,
  totalCellValue,
  type SubjectMatrixReport,
} from "./subjectMatrixReport";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function buildSubjectsMatrixHtml(report: SubjectMatrixReport): string {
  const sectionsHtml = report.groups
    .map((group) => {
      const ths = report.columns
        .map((col) => `<th class="align-${col.align}">${esc(col.label)}</th>`)
        .join("");

      const trs = matrixBlocks(group.rows)
        .map((block) => `<tr class="block-row"><td colspan="${report.columns.length}">${esc(block.label)}</td></tr>` + block.rows
          .map((row, idx) => {
            const tds = report.columns
              .map((col) => `<td class="align-${col.align}">${esc(cellValue(row, idx, col.key))}</td>`)
              .join("");
            return `<tr>${tds}</tr>`;
          })
          .join(""))
        .join("");

      const totalsRow = report.includeTotals
        ? `<tr class="totals-row">${report.columns
            .map((col, idx) => `<td class="align-${col.align}">${esc(totalCellValue(group.totals, col.key, idx))}</td>`)
            .join("")}</tr>`
        : "";

      return `
        <div class="section">
          <h3 class="group-title">${esc(group.title)}</h3>
          <table class="matrix-table">
            <thead><tr>${ths}</tr></thead>
            <tbody>${trs}${totalsRow}</tbody>
          </table>
        </div>
      `;
    })
    .join("");

  const grandSummary =
    report.includeTotals && report.groups.length > 1
      ? `<div class="grand-summary">
          <strong>Grand Total:</strong> ${report.grandTotals.count} Subject${report.grandTotals.count === 1 ? "" : "s"}
          &nbsp;·&nbsp; L: ${report.grandTotals.lectureHours}
          &nbsp;·&nbsp; T: ${report.grandTotals.tutorialHours}
          &nbsp;·&nbsp; P: ${report.grandTotals.practicalHours}
          &nbsp;·&nbsp; Hrs/Wk: ${report.grandTotals.hoursPerWeek}
          &nbsp;·&nbsp; Credits: ${report.grandTotals.credits}
        </div>`
      : "";

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #000; margin: 0; padding: 18px 20px; font-size: 11px; }
    ${EXAM_HEADER_STYLE}
    .section { margin-top: 14px; }
    .group-title { font-size: 12.5px; font-weight: 700; margin: 0 0 6px; padding: 0; break-after: avoid-page; }
    .matrix-table { width: 100%; border-collapse: collapse; font-size: 10px; }
    .matrix-table th, .matrix-table td { border: 1px solid #000; padding: 5px 6px; vertical-align: top; }
    .matrix-table thead th { font-weight: 700; font-size: 9.5px; }
    .matrix-table tbody tr { break-inside: avoid-page; }
    .matrix-table .block-row td { background: #e8e8e8; font-weight: 700; font-size: 10.5px; padding: 6px; }
    .totals-row td { font-weight: 700; border-top: 2px solid #000; }
    .align-left { text-align: left; }
    .align-center { text-align: center; }
    .align-right { text-align: right; }
    .grand-summary { margin-top: 14px; padding: 8px 10px; border: 1px solid #000; font-size: 11px; break-inside: avoid-page; }
  </style>
</head>
<body>
  ${examHeaderHTML({
    college: { name: report.collegeName, logoUrl: report.logoUrl },
    lines: [report.subtitle],
    title: report.title,
    meta: [
      [`Total Subjects: <strong>${report.grandTotals.count}</strong>`, `Date: ${esc(report.generatedAt)}`],
    ],
  })}
  ${sectionsHtml}
  ${grandSummary}
</body>
</html>`;
}

export async function exportSubjectsMatrixPdf(report: SubjectMatrixReport, filename: string): Promise<void> {
  const html = buildSubjectsMatrixHtml(report);
  const safeName = filename.endsWith(".pdf") ? filename : `${filename}.pdf`;
  await renderHtmlToPdf(html, safeName);
}
