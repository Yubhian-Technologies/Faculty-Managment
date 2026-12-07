"use client";

import { renderHtmlToPdf, renderMultiHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { logoSrc } from "@/lib/pdf/logo";
import { formatDateTime } from "@/lib/utils";
import type { PrintSection } from "./rules";

// Monthly Report downloads, built in the browser: PDF (htmlToPdf, the letterhead repeats on
// every page) and DOCX (docx, the letterhead is the page header). Empty sections never reach
// here (rules.ts departmentSections / consolidatedSections leave them out).

export interface ReportCollege { name?: string; affiliation?: string; address?: string; logoUrl?: string }

/** One printed report: a department's, or the consolidated one. */
export interface ReportDoc { title: string; subtitle?: string; sections: PrintSection[] }

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const linkify = (s: string) => esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u}</a>`);

function reportHtml(college: ReportCollege, doc: ReportDoc): string {
  const body = doc.sections.map((s) => `
    <div class="sec">${esc(s.title)}</div>
    ${s.groups.map((g) => `
      ${g.department ? `<div class="dept">${esc(g.department)}</div>` : ""}
      <ul>${g.points.map((p) => `<li>${linkify(p)}</li>`).join("")}</ul>`).join("")}`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(doc.title)}</title><style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px 36px; font-family: Arial, Helvetica, sans-serif; color: #1a1f36; font-size: 12.5px; width: 210mm; }
    .pdf-page-header { padding-bottom: 12px; }
    .lh { display: grid; grid-template-columns: 78px 1fr 78px; align-items: center; }
    .lh img { height: 66px; }
    .lh-c { text-align: center; }
    .lh-name { font-size: 19px; font-weight: bold; margin: 0; text-transform: uppercase; color: #13235b; }
    .lh-sub { font-size: 11px; color: #4b5470; margin: 3px 0 0; }
    .rule { height: 3px; background: #13235b; margin: 10px 0 2px; } .rule2 { height: 1px; background: #13235b; }
    .title { text-align: center; font-size: 15px; font-weight: bold; letter-spacing: 1px; margin: 0 0 2px; color: #13235b; text-transform: uppercase; }
    .subtitle { text-align: center; font-size: 12.5px; font-weight: bold; margin: 0 0 10px; }
    .sec { margin: 14px 0 4px; font-size: 13px; font-weight: bold; color: #13235b; text-transform: uppercase; border-bottom: 1.5px solid #13235b; padding-bottom: 3px; }
    .dept { margin: 8px 0 2px; font-weight: bold; font-size: 12px; }
    ul { margin: 4px 0 6px; padding-left: 22px; } li { margin: 3px 0; line-height: 1.5; text-align: justify; }
    a { color: #1a4fb5; word-break: break-all; }
    .sign { margin-top: 56px; text-align: right; font-weight: bold; }
    .foot { margin-top: 20px; font-size: 9.5px; color: #8a91a8; border-top: 1px solid #e1e5ef; padding-top: 6px; }
  </style></head><body>
    <div class="pdf-page-header">
      <div class="lh"><img src="${logoSrc(college.logoUrl)}" alt="" /><div class="lh-c">
        <p class="lh-name">${esc(college.name ?? "")}</p>
        ${college.affiliation ? `<p class="lh-sub">${esc(college.affiliation)}</p>` : ""}
        ${college.address ? `<p class="lh-sub">${esc(college.address)}</p>` : ""}
      </div><div></div></div>
      <div class="rule"></div><div class="rule2"></div>
    </div>
    <p class="title">${esc(doc.title)}</p>
    ${doc.subtitle ? `<p class="subtitle">${esc(doc.subtitle)}</p>` : ""}
    ${body}
    <div class="sign">PRINCIPAL</div>
    <div class="foot">Generated on ${esc(formatDateTime(new Date()))}</div>
  </body></html>`;
}

/** One PDF; several docs (every department) each start on a new page. */
export async function downloadPdf(college: ReportCollege, docs: ReportDoc[], filename: string): Promise<void> {
  const htmls = docs.map((d) => reportHtml(college, d));
  if (htmls.length === 1) await renderHtmlToPdf(htmls[0], filename, { pageNumbers: true });
  else await renderMultiHtmlToPdf(htmls, filename, { pageNumbers: true });
}

async function logoBytes(url: string): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(url);
    return res.ok ? await res.arrayBuffer() : null;
  } catch {
    return null;
  }
}

/** One DOCX; several docs (every department) each start on a new page. */
export async function downloadDocx(college: ReportCollege, docs: ReportDoc[], filename: string): Promise<void> {
  const d = await import("docx");
  const navy = "13235B";
  const logo = await logoBytes(logoSrc(college.logoUrl));
  const header = new d.Header({
    children: [
      ...(logo ? [new d.Paragraph({ alignment: d.AlignmentType.CENTER, children: [new d.ImageRun({
        type: new Uint8Array(logo)[0] === 0xff ? "jpg" : "png", data: logo, transformation: { width: 60, height: 60 },
      })] })] : []),
      new d.Paragraph({ alignment: d.AlignmentType.CENTER, children: [new d.TextRun({ text: (college.name ?? "").toUpperCase(), bold: true, size: 30, color: navy })] }),
      ...[college.affiliation, college.address].filter((t): t is string => !!t).map((t) =>
        new d.Paragraph({ alignment: d.AlignmentType.CENTER, children: [new d.TextRun({ text: t, size: 18, color: "4B5470" })] })),
      new d.Paragraph({ border: { bottom: { style: d.BorderStyle.DOUBLE, size: 6, color: navy, space: 4 } }, children: [] }),
    ],
  });

  const sectionOf = (doc: ReportDoc) => ({
    headers: { default: header },
    children: [
      new d.Paragraph({ alignment: d.AlignmentType.CENTER, spacing: { after: 60 }, children: [new d.TextRun({ text: doc.title.toUpperCase(), bold: true, size: 28, color: navy })] }),
      ...(doc.subtitle ? [new d.Paragraph({ alignment: d.AlignmentType.CENTER, spacing: { after: 200 }, children: [new d.TextRun({ text: doc.subtitle, bold: true, size: 24 })] })] : []),
      ...doc.sections.flatMap((s) => [
        new d.Paragraph({
          spacing: { before: 240, after: 80 },
          border: { bottom: { style: d.BorderStyle.SINGLE, size: 6, color: navy, space: 2 } },
          children: [new d.TextRun({ text: s.title.toUpperCase(), bold: true, size: 24, color: navy })],
        }),
        ...s.groups.flatMap((g) => [
          ...(g.department ? [new d.Paragraph({ spacing: { before: 120 }, children: [new d.TextRun({ text: g.department, bold: true, size: 22 })] })] : []),
          ...g.points.map((p) => new d.Paragraph({ bullet: { level: 0 }, alignment: d.AlignmentType.JUSTIFIED, spacing: { after: 60 }, children: [new d.TextRun({ text: p, size: 22 })] })),
        ]),
      ]),
      new d.Paragraph({ alignment: d.AlignmentType.RIGHT, spacing: { before: 800 }, children: [new d.TextRun({ text: "PRINCIPAL", bold: true, size: 22 })] }),
    ],
  });

  const blob = await d.Packer.toBlob(new d.Document({ styles: { default: { document: { run: { font: "Arial" } } } }, sections: docs.map(sectionOf) }));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
