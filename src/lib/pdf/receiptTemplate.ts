import { dmy } from "@/lib/utils";
import type { Receipt } from "@/lib/eventRequests/types";
import { rupeesInWords } from "@/lib/pdf/feeReceiptTemplate";

// The college's printed receipt, drawn the way the paper one is laid out: the college name, RECEIPT, "Received with thanks Rs. __/-
// (Rupees __) towards __", the boxed amount, and the Principal / Signature of the recipient line. It stands in for a bill that
// does not exist. The same HTML is the on-screen preview and the PDF.

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function getReceiptHTML(r: Receipt, opts: { collegeName: string }): string {
  const rs = r.amount.toLocaleString("en-IN");
  const words = rupeesInWords(r.amount).replace(/^Indian Rupees /, "");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Receipt</title><style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #fff; color: #111; font-family: "Times New Roman", Times, serif; font-size: 12pt; }
  .page { width: 190mm; margin: 0 auto; padding: 8mm 6mm 6mm; border: 1px solid #111; }
  .top { text-align: center; position: relative; }
  .top .college { font-size: 12pt; letter-spacing: .2px; text-transform: uppercase; }
  .top .dt { position: absolute; right: 0; top: 0; }
  .top .title { margin-top: 9mm; text-decoration: underline; }
  .line { display: flex; align-items: baseline; gap: 2mm; margin-top: 7mm; line-height: 1.5; }
  .fill { flex: 1; border-bottom: 1px solid #111; font-weight: 700; padding: 0 2mm; min-height: 1.3em; }
  .fill.sm { flex: 0 0 34mm; text-align: center; }
  .foot { display: flex; align-items: flex-end; justify-content: space-between; margin-top: 12mm; }
  .box { border: 1px solid #111; padding: 3mm 4mm; width: 62mm; display: flex; gap: 2mm; align-items: baseline; }
  .box .fill { text-align: left; }
  .sig { text-align: center; }
  .sig b { display: block; margin-top: 1mm; font-weight: 700; }
  </style></head><body><div class="page">
    <div class="top"><div class="college">${esc(opts.collegeName)}</div><div class="dt">Dt. <span style="display:inline-block;min-width:30mm;border-bottom:1px solid #111;text-align:center;font-weight:700">${esc(dmy(r.date))}</span></div><div class="title">RECEIPT</div></div>
    <div class="line"><span>Received with thanks Rs.</span><span class="fill sm">${esc(rs)}</span><span>/-</span><span>(Rupees</span><span class="fill">${esc(words)}</span><span>)</span></div>
    <div class="line"><span>towards</span><span class="fill">${esc(r.towards)}</span></div>
    <div class="foot">
      <div class="box"><span>Rs.</span><span class="fill">${esc(rs)}</span></div>
      <div class="sig">Principal</div>
      <div class="sig">Signature of the recipient<b>${esc(r.recipientName)}</b></div>
    </div>
  </div></body></html>`;
}
