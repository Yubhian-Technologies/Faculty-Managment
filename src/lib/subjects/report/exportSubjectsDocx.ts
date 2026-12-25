import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { logoSrc } from "@/lib/pdf/logo";
import {
  cellValue,
  matrixBlocks,
  totalCellValue,
  type SubjectMatrixColumnDef,
  type SubjectMatrixReport,
} from "./subjectMatrixReport";

const CELL_BORDERS = {
  top: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
  left: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
  right: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
};

const NO_BORDERS = {
  top: { style: BorderStyle.NONE, size: 0, color: "000000" },
  bottom: { style: BorderStyle.NONE, size: 0, color: "000000" },
  left: { style: BorderStyle.NONE, size: 0, color: "000000" },
  right: { style: BorderStyle.NONE, size: 0, color: "000000" },
};

function docxAlign(align: SubjectMatrixColumnDef["align"]) {
  if (align === "right") return AlignmentType.RIGHT;
  if (align === "center") return AlignmentType.CENTER;
  return AlignmentType.LEFT;
}

async function fetchLogoBytes(url?: string): Promise<Uint8Array | null> {
  try {
    const src = logoSrc(url);
    const res = await fetch(src);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

export async function exportSubjectsMatrixDocx(report: SubjectMatrixReport, filename: string): Promise<void> {
  const logoBytes = await fetchLogoBytes(report.logoUrl);

  const headerChildren: (Paragraph | Table)[] = [];

  // College letterhead table: Logo on left, College Name + Title centered
  headerChildren.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: NO_BORDERS,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 15, type: WidthType.PERCENTAGE },
              borders: NO_BORDERS,
              children: [
                logoBytes
                  ? new Paragraph({
                      children: [
                        new ImageRun({
                          data: logoBytes,
                          transformation: { width: 58, height: 58 },
                          type: "png",
                        }),
                      ],
                    })
                  : new Paragraph({ text: "" }),
              ],
            }),
            new TableCell({
              width: { size: 70, type: WidthType.PERCENTAGE },
              borders: NO_BORDERS,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 40 },
                  children: [new TextRun({ text: report.collegeName.toUpperCase(), bold: true, size: 28, font: "Arial" })],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 40 },
                  children: [new TextRun({ text: report.subtitle, size: 20, font: "Arial" })],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [new TextRun({ text: report.title, bold: true, size: 22, font: "Arial" })],
                }),
              ],
            }),
            new TableCell({
              width: { size: 15, type: WidthType.PERCENTAGE },
              borders: NO_BORDERS,
              children: [new Paragraph({ text: "" })],
            }),
          ],
        }),
      ],
    }),
  );

  // Meta bar + horizontal rule
  headerChildren.push(
    new Paragraph({
      spacing: { before: 80, after: 160 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: "000000" } },
      children: [
        new TextRun({ text: `Total Subjects: ${report.grandTotals.count}`, bold: true, size: 18, font: "Arial" }),
        new TextRun({ text: `    |    Date: ${report.generatedAt}`, size: 18, font: "Arial", color: "000000" }),
      ],
    }),
  );

  const bodyChildren: (Paragraph | Table)[] = [];

  for (const group of report.groups) {
    bodyChildren.push(
      new Paragraph({
        spacing: { before: 200, after: 80 },
        keepNext: true,
        children: [new TextRun({ text: `  ${group.title}`, bold: true, size: 20, font: "Arial", color: "000000" })],
      }),
    );

    const headerRow = new TableRow({
      tableHeader: true,
      cantSplit: true,
      children: report.columns.map(
        (col) =>
          new TableCell({
            borders: CELL_BORDERS,
            margins: { top: 60, bottom: 60, left: 80, right: 80 },
            children: [
              new Paragraph({
                alignment: docxAlign(col.align),
                children: [new TextRun({ text: col.label, bold: true, size: 17, font: "Arial", color: "000000" })],
              }),
            ],
          }),
      ),
    });

    // One table: Theory, Practical and Co-Curricular each under a shaded heading band, numbered from 1.
    const dataRows = matrixBlocks(group.rows).flatMap((block) => [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            borders: CELL_BORDERS,
            columnSpan: report.columns.length,
            shading: { type: ShadingType.CLEAR, fill: "E8E8E8" },
            margins: { top: 80, bottom: 80, left: 80, right: 80 },
            children: [new Paragraph({ keepNext: true, children: [new TextRun({ text: block.label, bold: true, size: 18, font: "Arial" })] })],
          }),
        ],
      }),
      ...block.rows.map(
          (row, idx) =>
            new TableRow({
              cantSplit: true,
              children: report.columns.map(
                (col) =>
                  new TableCell({
                    borders: CELL_BORDERS,
                    shading: idx % 2 === 1 ? { type: ShadingType.CLEAR, fill: "F9FAFB" } : undefined,
                    margins: { top: 50, bottom: 50, left: 80, right: 80 },
                    children: [
                      new Paragraph({
                        alignment: docxAlign(col.align),
                        children: [new TextRun({ text: cellValue(row, idx, col.key), size: 17, font: "Arial" })],
                      }),
                    ],
                  }),
              ),
            }),
      ),
    ]);

    const rows: TableRow[] = [headerRow, ...dataRows];
    if (report.includeTotals) {
      rows.push(
        new TableRow({
          cantSplit: true,
          children: report.columns.map(
            (col, idx) =>
              new TableCell({
                borders: CELL_BORDERS,
                margins: { top: 60, bottom: 60, left: 80, right: 80 },
                children: [
                  new Paragraph({
                    alignment: docxAlign(col.align),
                    children: [
                      new TextRun({
                        text: totalCellValue(group.totals, col.key, idx),
                        bold: true,
                        size: 17,
                        font: "Arial",
                      }),
                    ],
                  }),
                ],
              }),
          ),
        }),
      );
    }

    bodyChildren.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows,
      }),
    );
  }

  if (report.includeTotals && report.groups.length > 1) {
    bodyChildren.push(
      new Paragraph({
        spacing: { before: 200 },
        children: [
          new TextRun({
            text: `Grand Total: ${report.grandTotals.count} Subjects  ·  L: ${report.grandTotals.lectureHours}  ·  T: ${report.grandTotals.tutorialHours}  ·  P: ${report.grandTotals.practicalHours}  ·  Hrs/Wk: ${report.grandTotals.hoursPerWeek}  ·  Credits: ${report.grandTotals.credits}`,
            bold: true,
            size: 18,
            font: "Arial",
          }),
        ],
      }),
    );
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 720, right: 720, bottom: 720, left: 720 },
          },
        },
        children: [...headerChildren, ...bodyChildren],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".docx") ? filename : `${filename}.docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
