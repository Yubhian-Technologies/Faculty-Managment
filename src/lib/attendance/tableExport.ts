import ExcelJS from "exceljs";
import { escapeHtml } from "@/lib/timetable/facultyTimetablePdf";
import { renderHtmlToPdf, type PdfRenderOptions } from "@/lib/pdf/htmlToPdf";
import { EXAM_HEADER_STYLE, examHeaderHTML } from "@/lib/pdf/examHeader";
import { dmy } from "@/lib/utils";

// One heading + a header row + body rows, as the Not Posted report shows them.
// `subtitle` is the filter line (department, date or range, ...) printed under
// the heading. Same exceljs / renderHtmlToPdf / docx approach across attendance
// registers so Excel, Word (.docx) and PDF downloads behave identically.
export interface ExportCollegeHeader {
  name?: string;
  address?: string;
  phone?: string;
  logoUrl?: string;
}

export interface TableExport {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number)[][];
  /** Prints the college letterhead (logo + name) above the title; absent = title only, as before. */
  college?: ExportCollegeHeader;
  /** A person's photo printed above the table (Excel, Word). Best effort: a photo that cannot be loaded is left out. */
  photoUrl?: string | null;
}

export interface TableSectionExport {
  heading?: string;
  metaLines?: [string, string][];
  headers: string[];
  rows: (string | number)[][];
  notes?: string[];
  leftCols?: number[];
  isRedCell?: (value: string | number, colIdx: number) => boolean;
}

export interface MultiTableExport {
  title: string;
  subtitle?: string;
  metaLines?: [string, string][];
  college?: ExportCollegeHeader;
  photoUrl?: string | null;
  sections: TableSectionExport[];
  signatures?: string[];
  landscape?: boolean;
  /** Excel tab name (default "Attendance Register"). */
  sheetName?: string;
}

/** A stored "YYYY-MM-DD" cell is printed in the site's DD/MM/YYYY. */
const shown = (v: string | number) => (typeof v === "string" ? dmy(v) : v);

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A stored photo (Firebase Storage has no CORS policy for this app) fetched through the same-origin proxy; null when it cannot be loaded. */
async function fetchPhotoBytes(photoUrl?: string | null): Promise<Uint8Array | null> {
  if (!photoUrl) return null;
  try {
    const src = /^https:\/\/firebasestorage\.googleapis\.com\//.test(photoUrl) ? `/api/pdf/image-proxy?url=${encodeURIComponent(photoUrl)}` : photoUrl;
    const res = await fetch(src);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    // Only PNG / JPEG are placed (Excel and Word cannot take WebP).
    return bytes[0] === 0xff || (bytes[0] === 0x89 && bytes[1] === 0x50) ? bytes : null;
  } catch {
    return null;
  }
}

async function fetchLogoBytes(logoUrl?: string): Promise<Uint8Array | null> {
  try {
    const raw = logoUrl || "/vishnulogo.png";
    const src = /^https?:|^data:/i.test(raw) ? raw : new URL(raw, window.location.origin).href;
    const res = await fetch(src);
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export async function downloadTableXlsx({ title, subtitle, headers, rows, college, photoUrl }: TableExport, filename: string): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Report");
  const cols = headers.length;
  const photo = await fetchPhotoBytes(photoUrl);
  if (college?.name) {
    const name = sheet.addRow([college.name.toUpperCase()]);
    name.font = { bold: true, size: 14 };
    name.alignment = { horizontal: "center" };
    sheet.mergeCells(name.number, 1, name.number, cols);
  }
  const heading = sheet.addRow([title]);
  heading.font = { bold: true, size: 13 };
  sheet.mergeCells(heading.number, 1, heading.number, cols);
  if (subtitle) {
    const sub = sheet.addRow([subtitle]);
    sheet.mergeCells(sub.number, 1, sub.number, cols);
  }
  if (photo) {
    // Passport-size photo above the table: five blank rows hold it.
    const top = sheet.rowCount;
    for (let i = 0; i < 5; i++) sheet.addRow([]);
    const id = workbook.addImage({ buffer: photo as unknown as ExcelJS.Buffer, extension: photo[0] === 0xff ? "jpeg" : "png" });
    sheet.addImage(id, { tl: { col: 0, row: top }, ext: { width: 90, height: 110 } });
  }
  sheet.addRow([]);
  const thin = { style: "thin" as const };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const header = sheet.addRow(headers);
  header.font = { bold: true };
  header.eachCell((c) => { c.border = border; });
  for (const r of rows) sheet.addRow(r.map(shown)).eachCell({ includeEmpty: true }, (c) => { c.border = border; });
  headers.forEach((h, i) => {
    const longest = Math.max(h.length, ...rows.map((r) => String(r[i] ?? "").length));
    sheet.getColumn(i + 1).width = Math.min(Math.max(longest + 2, 8), 40);
  });
  const buffer = (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
  triggerBlobDownload(
    new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`,
  );
}

/** Downloads one or more structured report tables as an Excel workbook (.xlsx) with letterhead & styling. */
export async function downloadMultiTableXlsx(doc: MultiTableExport, filename: string): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(doc.sheetName ?? "Attendance Register");
  const maxCols = Math.max(1, ...doc.sections.map((s) => s.headers.length));
  const thin = { style: "thin" as const };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const addCentered = (text: string, size: number, bold = true) => {
    const row = sheet.addRow([text]);
    sheet.mergeCells(row.number, 1, row.number, maxCols);
    row.getCell(1).font = { bold, size };
    row.getCell(1).alignment = { horizontal: "center" };
  };
  if (doc.college?.name) addCentered(doc.college.name.toUpperCase(), 14);
  if (doc.college?.address) addCentered(doc.college.address, 10, false);
  if (doc.college?.phone) addCentered(`Tel : ${doc.college.phone}`, 10, false);
  addCentered(doc.title, 12);
  if (doc.subtitle) addCentered(doc.subtitle, 10, false);
  for (const [k, v] of doc.metaLines ?? []) {
    const row = sheet.addRow([`${k} : ${v}`]);
    sheet.mergeCells(row.number, 1, row.number, maxCols);
  }
  sheet.addRow([]);

  const colWidths = new Array<number>(maxCols).fill(10);
  for (const sec of doc.sections) {
    if (sec.heading) {
      const hr = sheet.addRow([sec.heading]);
      sheet.mergeCells(hr.number, 1, hr.number, Math.max(sec.headers.length, 1));
      hr.getCell(1).font = { bold: true, size: 11 };
    }
    for (const [k, v] of sec.metaLines ?? []) {
      const mr = sheet.addRow([`${k} : ${v}`]);
      sheet.mergeCells(mr.number, 1, mr.number, Math.max(sec.headers.length, 1));
    }
    const headerRow = sheet.addRow(sec.headers);
    headerRow.font = { bold: true };
    headerRow.eachCell((c, col) => {
      c.border = border;
     
      c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      colWidths[col - 1] = Math.max(colWidths[col - 1] ?? 8, String(c.value ?? "").length + 3);
    });
    for (const rawRow of sec.rows) {
      const mapped = rawRow.map(shown);
      const xr = sheet.addRow(mapped);
      xr.eachCell({ includeEmpty: true }, (c, col) => {
        c.border = border;
        const left = sec.leftCols?.includes(col - 1);
        c.alignment = { horizontal: left ? "left" : "center", vertical: "middle", wrapText: true };
        const val = mapped[col - 1] ?? "";
        if (sec.isRedCell?.(val, col - 1)) c.font = { color: { argb: "FF000000" }, bold: true };
        colWidths[col - 1] = Math.max(colWidths[col - 1] ?? 8, String(val).length + 3);
      });
    }
    for (const note of sec.notes ?? []) {
      const nr = sheet.addRow([note]);
      sheet.mergeCells(nr.number, 1, nr.number, maxCols);
    }
    sheet.addRow([]);
  }

  if (doc.signatures?.length) {
    sheet.addRow([]);
    const sigRow = sheet.addRow([]);
    const step = Math.max(1, Math.floor(maxCols / doc.signatures.length));
    doc.signatures.forEach((label, i) => {
      const c = sigRow.getCell(1 + i * step);
      c.value = label;
      c.font = { bold: true };
    });
  }
  colWidths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = Math.min(Math.max(w, 8), 42);
  });
  sheet.pageSetup = { orientation: doc.landscape || maxCols >= 7 ? "landscape" : "portrait", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  const buffer = (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
  triggerBlobDownload(
    new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`,
  );
}

/** Downloads one or more structured report tables as a Word Document (.docx). */
export async function downloadMultiTableDocx(doc: MultiTableExport, filename: string): Promise<void> {
  const d = await import("docx");
  const logo = await fetchLogoBytes(doc.college?.logoUrl);
  const photo = await fetchPhotoBytes(doc.photoUrl);
  const maxCols = Math.max(1, ...doc.sections.map((s) => s.headers.length));
  const useLandscape = doc.landscape ?? maxCols >= 7;
  const navy = "13235B";
  const thinBorder = { style: d.BorderStyle.SINGLE, size: 4, color: "000000" };
  const cellBorders = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

  const children: (InstanceType<typeof d.Paragraph> | InstanceType<typeof d.Table>)[] = [];

  if (logo) {
    children.push(
      new d.Paragraph({
        alignment: d.AlignmentType.CENTER,
        spacing: { after: 60 },
        children: [
          new d.ImageRun({
            type: logo[0] === 0xff ? "jpg" : "png",
            data: logo,
            transformation: { width: 52, height: 52 },
          }),
        ],
      }),
    );
  }
  if (doc.college?.name) {
    children.push(new d.Paragraph({
      alignment: d.AlignmentType.CENTER,
      spacing: { after: 40 },
      children: [new d.TextRun({ text: doc.college.name.toUpperCase(), bold: true, size: 28, color: navy })],
    }));
  }
  for (const line of [doc.college?.address, doc.college?.phone ? `Tel : ${doc.college.phone}` : ""].filter((x): x is string => !!x)) {
    children.push(new d.Paragraph({
      alignment: d.AlignmentType.CENTER,
      spacing: { after: 20 },
      children: [new d.TextRun({ text: line, size: 18, color: "000000" })],
    }));
  }
  children.push(new d.Paragraph({
    alignment: d.AlignmentType.CENTER,
    spacing: { before: 80, after: 40 },
    children: [new d.TextRun({ text: doc.title.toUpperCase(), bold: true, size: 24, color: navy })],
  }));
  if (photo) {
    children.push(new d.Paragraph({
      alignment: d.AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [new d.ImageRun({ type: photo[0] === 0xff ? "jpg" : "png", data: photo, transformation: { width: 90, height: 110 } })],
    }));
  }
  if (doc.subtitle) {
    children.push(new d.Paragraph({
      alignment: d.AlignmentType.CENTER,
      spacing: { after: 100 },
      children: [new d.TextRun({ text: doc.subtitle, size: 19, color: "000000" })],
    }));
  }
  for (const [k, v] of doc.metaLines ?? []) {
    children.push(new d.Paragraph({
      spacing: { after: 40 },
      children: [
        new d.TextRun({ text: `${k}: `, bold: true, size: 19 }),
        new d.TextRun({ text: v, size: 19 }),
      ],
    }));
  }

  for (const sec of doc.sections) {
    if (sec.heading) {
      children.push(new d.Paragraph({
        spacing: { before: 160, after: 60 },
        children: [new d.TextRun({ text: sec.heading, bold: true, size: 21, color: navy })],
      }));
    }
    for (const [k, v] of sec.metaLines ?? []) {
      children.push(new d.Paragraph({
        spacing: { after: 40 },
        children: [
          new d.TextRun({ text: `${k}: `, bold: true, size: 18 }),
          new d.TextRun({ text: v, size: 18 }),
        ],
      }));
    }

    const fontPt = sec.headers.length >= 12 ? 14 : sec.headers.length >= 8 ? 16 : 18;
    const headerRow = new d.TableRow({
      tableHeader: true,
      children: sec.headers.map((h) => new d.TableCell({
        borders: cellBorders,
        margins: { top: 60, bottom: 60, left: 60, right: 60 },
        children: [new d.Paragraph({
          alignment: d.AlignmentType.CENTER,
          children: [new d.TextRun({ text: h, bold: true, size: fontPt })],
        })],
      })),
    });

    const bodyRows = sec.rows.map((r) => {
      const mapped = r.map(shown);
      return new d.TableRow({
        children: sec.headers.map((_, colIdx) => {
          const val = mapped[colIdx] ?? "";
          const isLeft = sec.leftCols?.includes(colIdx);
          const isRed = sec.isRedCell?.(val, colIdx);
          return new d.TableCell({
            borders: cellBorders,
            margins: { top: 50, bottom: 50, left: 60, right: 60 },
            children: [new d.Paragraph({
              alignment: isLeft ? d.AlignmentType.LEFT : d.AlignmentType.CENTER,
              children: [new d.TextRun({
                text: String(val),
                size: fontPt,
                ...(isRed ? { bold: true } : {}),
              })],
            })],
          });
        }),
      });
    });

    children.push(new d.Table({
      width: { size: 100, type: d.WidthType.PERCENTAGE },
      rows: [headerRow, ...bodyRows],
    }));

    for (const note of sec.notes ?? []) {
      children.push(new d.Paragraph({
        spacing: { before: 80, after: 40 },
        children: [new d.TextRun({ text: note, size: 17, color: "000000" })],
      }));
    }
  }

  if (doc.signatures?.length) {
    children.push(new d.Paragraph({ spacing: { before: 360 }, children: [] }));
    const noBorder = { style: d.BorderStyle.NONE, size: 0, color: "000000" };
    const noBorders = { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder };
    children.push(new d.Table({
      width: { size: 100, type: d.WidthType.PERCENTAGE },
      borders: noBorders,
      rows: [
        new d.TableRow({
          children: doc.signatures.map((sig, i) => new d.TableCell({
            borders: noBorders,
            children: [new d.Paragraph({
              alignment: i === 0 ? d.AlignmentType.LEFT : i === doc.signatures!.length - 1 ? d.AlignmentType.RIGHT : d.AlignmentType.CENTER,
              children: [new d.TextRun({ text: sig, bold: true, size: 19 })],
            })],
          })),
        }),
      ],
    }));
  }

  const wordDoc = new d.Document({
    styles: { default: { document: { run: { font: "Arial" } } } },
    sections: [{
      properties: {
        page: {
          size: { orientation: useLandscape ? d.PageOrientation.LANDSCAPE : d.PageOrientation.PORTRAIT },
          margin: { top: 720, bottom: 720, left: 720, right: 720 },
        },
      },
      children,
    }],
  });
  const blob = await d.Packer.toBlob(wordDoc);
  triggerBlobDownload(blob, filename.endsWith(".docx") ? filename : `${filename}.docx`);
}

export async function downloadTableDocx(
  table: TableExport,
  filename: string,
  opts?: { notes?: string[]; signatures?: string[]; landscape?: boolean; leftCols?: number[]; isRedCell?: (v: string | number, colIdx: number) => boolean },
): Promise<void> {
  await downloadMultiTableDocx({
    title: table.title,
    subtitle: table.subtitle,
    college: table.college,
    photoUrl: table.photoUrl,
    landscape: opts?.landscape,
    signatures: opts?.signatures,
    sections: [{
      headers: table.headers,
      rows: table.rows,
      notes: opts?.notes,
      leftCols: opts?.leftCols,
      isRedCell: opts?.isRedCell,
    }],
  }, filename);
}

export async function downloadTablePdf({ title, subtitle, headers, rows, college }: TableExport, filename: string, opts?: PdfRenderOptions): Promise<void> {
  const cell = "border:1px solid #000;padding:5px;text-align:left";
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>${college?.name ? `<style>${EXAM_HEADER_STYLE}</style>` : ""}</head>
    <body style="font-family:Arial,sans-serif;padding:24px;color: #000">
      ${college?.name ? examHeaderHTML({ college: { name: college.name, logoUrl: college.logoUrl }, title }) : `<h2 style="margin:0">${escapeHtml(title)}</h2>`}
      ${subtitle ? `<p style="margin:4px 0 12px;color: #000;font-size:13px">${escapeHtml(subtitle)}</p>` : ""}
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead><tr>${headers.map((h) => `<th style="${cell};">${escapeHtml(h)}</th>`).join("")}</tr></thead>
        <tbody>${rows.map((r) => `<tr>${r.map((v) => `<td style="${cell}">${escapeHtml(String(shown(v) ?? ""))}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>
    </body></html>`;
  await renderHtmlToPdf(html, filename.endsWith(".pdf") ? filename : `${filename}.pdf`, opts);
}
