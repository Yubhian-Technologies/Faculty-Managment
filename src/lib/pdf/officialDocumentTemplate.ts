import { logoSrc } from "@/lib/pdf/logo";
import { recipientLines } from "@/lib/officialDocuments/rules";
import { kindName, type DocumentBlock, type OfficialDocument } from "@/types/officialDocument";

// One renderer for the on-screen preview and the printed / PDF copy of a Circular, Notice or Letter.
// The header (logo, name, affiliation, address, Ref. No., Date) and the footer (sender, To, Copy to) are fixed;
// only the college's own details change. Every typed value is escaped.

const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const dmy = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);
/** Escaped text with **bold** and __underline__ marks turned into tags (marks only count around real words, so "______" blanks stay). */
export const rich = (s: string) =>
  esc(s)
    .replace(/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*/g, "<b>$1</b>")
    .replace(/__([^_\s](?:[^_]*[^_\s])?)__/g, "<u>$1</u>");
const nl = (s: string) => esc(s).replace(/\n/g, "<br/>");
const safeImage = (u: string) => (u.startsWith("https://firebasestorage.googleapis.com/") ? u.replace(/["<>\s]/g, "") : "");

export interface DocumentCollege { name: string; affiliation?: string; address?: string; logoUrl?: string }
type Printable = Pick<OfficialDocument, "kind" | "kindLabel" | "source" | "title" | "refNo" | "date" | "blocks" | "letter" | "signatory" | "toLabels" | "copyToLabels"> & {
  to?: { layout?: "INLINE" | "STACKED"; joined?: string[] };
  copyTo?: { layout?: "INLINE" | "STACKED"; joined?: string[] };
};

export const DOCUMENT_STYLE = `
  .od { font-family: "Times New Roman", Georgia, serif; color: #000; font-size: 15px; line-height: 1.45; background: #fff; }
  .od .page { width: 210mm; min-height: 290mm; padding: 12mm 16mm 14mm; box-sizing: border-box; }
  .od .hd { display: flex; align-items: center; gap: 14px; padding-bottom: 6px; border-bottom: 1.5px solid #000; }
  .od .hd img { height: 70px; width: auto; }
  .od .hd .tx { flex: 1; text-align: center; }
  .od .college { font-size: 20px; font-weight: bold; margin: 0; text-transform: uppercase; }
  .od .sub { font-size: 11.5px; margin: 2px 0 0; }
  .od .meta { display: flex; justify-content: space-between; font-weight: bold; margin: 12px 2px 14px; }
  .od h2.kind { text-align: center; font-size: 17px; margin: 0 0 4px; text-decoration: underline; letter-spacing: .5px; }
  .od h3.title { text-align: center; font-size: 15.5px; margin: 0 0 12px; }
  .od .body > * { margin: 0 0 10px; }
  .od h1.b1 { font-size: 18px; } .od h2.b2 { font-size: 16.5px; } .od h3.b3 { font-size: 15px; }
  .od .body .ctr { text-align: center; }
  .od p.para { white-space: pre-wrap; text-align: justify; }
  .od p.para.lft { text-align: left; }
  .od p.para.ctr { text-align: center; }
  .od ul, .od ol { padding-left: 26px; }
  .od table { width: 100%; border-collapse: collapse; }
  .od th, .od td { border: 1px solid #000; padding: 3px 7px; text-align: left; vertical-align: top; }
  .od th { text-align: center; font-weight: bold; }
  .od tr { break-inside: avoid; }
  .od figure { text-align: center; } .od figure img { max-width: 100%; } .od figcaption { font-size: 12.5px; }
  .od .sign { margin-top: 36px; text-align: right; font-weight: bold; padding-right: 6mm; break-inside: avoid; }
  .od .sign span { display: block; font-weight: normal; }
  .od .foot { margin-top: 22px; break-inside: avoid; }
  .od .foot p { margin: 0 0 6px; }
  .od .foot .rcp { margin: 0 0 2px; display: flex; }
  .od .foot .rcp b { flex: 0 0 62px; }
  .od .letter p { margin: 0 0 8px; }
  .od .rt { text-align: right; }
`;

function blockHtml(b: DocumentBlock): string {
  switch (b.type) {
    case "heading": return `<h${b.level} class="b${b.level}${b.align === "center" ? " ctr" : ""}">${rich(b.text)}</h${b.level}>`;
    case "paragraph": return b.text ? `<p class="para${b.align === "center" ? " ctr" : b.align === "left" ? " lft" : ""}">${rich(b.text)}</p>` : "";
    case "bullets": {
      const tag = b.ordered ? "ol" : "ul";
      return `<${tag}>${b.items.filter(Boolean).map((i) => `<li>${rich(i)}</li>`).join("")}</${tag}>`;
    }
    case "table": {
      if (!b.rows.length) return "";
      const [first, ...rest] = b.rows;
      const head = b.headerRow ? `<tr>${first.map((c) => `<th>${rich(c)}</th>`).join("")}</tr>` : "";
      const bodyRows = (b.headerRow ? rest : b.rows).map((r) => `<tr>${r.map((c) => `<td>${rich(c).replace(/\n/g, "<br/>")}</td>`).join("")}</tr>`).join("");
      return `<table>${head}${bodyRows}</table>`;
    }
    case "image": {
      const u = safeImage(b.url);
      return u ? `<figure><img src="${u}" style="width:${b.widthPercent}%" alt="" />${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ""}</figure>` : "";
    }
  }
}

/** One recipient line: names one after another with " / ", or one below the other. */
function recipientsHtml(label: string, labels: string[], spec?: { layout?: "INLINE" | "STACKED"; joined?: string[] }, keepEmpty = false): string {
  if (!labels.length) return keepEmpty ? `<p><b>${label}:</b> &nbsp;</p>` : "";
  const lines = recipientLines(labels, spec ?? {});
  if (lines.length === 1) return `<p><b>${label}:</b> ${lines[0].map(esc).join(" / ")}</p>`;
  // Several lines: the heading on the first, a colon leading each following line.
  return lines.map((ln, i) => `<div class="rcp"><b>${i === 0 ? label : ""}</b><span>: ${ln.map(esc).join(" / ")}</span></div>`).join("");
}

export function getOfficialDocumentHTML(d: { college: DocumentCollege; doc: Printable }): string {
  const { college, doc } = d;
  const header = `<div class="hd"><img src="${logoSrc(college.logoUrl)}" alt="" /><div class="tx">
      <p class="college">${esc(college.name)}</p>
      ${college.affiliation ? `<p class="sub">${esc(college.affiliation)}</p>` : ""}${college.address ? `<p class="sub">${esc(college.address)}</p>` : ""}
    </div></div>`;
  const refText = doc.refNo ? esc(doc.refNo) : "&nbsp;______________________";
  const body = doc.blocks.map(blockHtml).join("");

  const toBlock = `<div class="foot">
      ${recipientsHtml("To", doc.toLabels, doc.to, true)}
      ${doc.copyToLabels.length ? recipientsHtml("Copy to", doc.copyToLabels, doc.copyTo) : ""}
    </div>`;
  const sourceLine = doc.source ? `<p style="margin:6px 0"><b>Reference:</b> ${esc(doc.source)}</p>` : "";
  const sign = `<div class="sign">${esc(doc.signatory.name)}<span>${esc(doc.signatory.designation)}</span></div>`;

  if (doc.kind === "LETTER") {
    const l = doc.letter ?? { from: "", to: "", through: "", salutation: "", subject: "", closing: "", regards: "" };
    return `<div class="od"><div class="page">${header}
      <p class="rt" style="margin:12px 0 4px"><b>Ref. No.:</b> ${refText} &nbsp;&nbsp; <b>Date:</b> ${dmy(doc.date)}</p>
      ${sourceLine}
      <div class="letter">
        ${l.from ? `<p><b>From</b><br/>${nl(l.from)}</p>` : ""}
        ${l.to ? `<p><b>To</b><br/>${nl(l.to)}</p>` : ""}
        ${l.through ? `<p><i>Through: ${esc(l.through)}</i></p>` : ""}
        ${l.salutation ? `<p>${esc(l.salutation)}</p>` : ""}
        ${l.subject ? `<p style="text-align:center"><b><u>Sub: ${esc(l.subject)}</u></b></p>` : ""}
        <div class="body">${body}</div>
        ${l.closing ? `<p>${nl(l.closing)}</p>` : ""}
        ${l.regards ? `<p>${nl(l.regards)}</p>` : ""}
      </div>
      ${sign}${toBlock}
    </div></div>`;
  }

  return `<div class="od"><div class="page">${header}
    <div class="meta"><span>Ref. No.: ${refText}</span><span>Date: ${dmy(doc.date)}</span></div>
    <h2 class="kind">${esc(kindName(doc).toUpperCase())}</h2>
    <h3 class="title">${esc(doc.title)}</h3>
    ${sourceLine}
    <div class="body">${body}</div>
    ${sign}${toBlock}
  </div></div>`;
}

/** A complete HTML page of the same document, for the PDF renderer. */
export function getOfficialDocumentPage(d: Parameters<typeof getOfficialDocumentHTML>[0]): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8" /><style>body{margin:0}${DOCUMENT_STYLE}</style></head><body>${getOfficialDocumentHTML(d)}</body></html>`;
}
