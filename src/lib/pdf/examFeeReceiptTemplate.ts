import { logoSrc } from "@/lib/pdf/logo";
import { rupeesInWords, type FeeReceiptData } from "@/lib/pdf/feeReceiptTemplate";
import { formatDate } from "@/lib/utils";

// Print-ready receipt for an online exam fee payment: letterhead with the college logo, receipt number and
// transaction details, one line per subject, the late fee and the total. The gateway's charges are never shown.

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function getExamFeeReceiptHTML(d: FeeReceiptData): string {
  const p = d.payment;
  if (p.purpose.kind !== "EXAM") throw new Error("Not an exam fee payment");
  const paidOn = formatDate(new Date(p.settledAt ?? p.createdAt));
  const meta: [string, unknown][] = [
    ["Receipt No", p.receiptNo ?? p.id], ["Dated", paidOn], ["Regd. No", p.studentRollNumber], ["Name", p.studentName],
    ["Class", d.classLine || p.studentDepartment || ""], ["Payment Mode", ["Online - CCAvenue", p.paymentMode, p.cardName].filter(Boolean).join(" / ")],
    ["Order No", p.id], ["Transaction ID", p.trackingId ?? ""], ["Bank Ref No", p.bankRefNo ?? ""],
  ];
  const rows = p.purpose.items.map((i, n) => `<tr><td class="n">${n + 1}</td><td>${esc(i.code)}</td><td>${esc(i.name)}</td><td class="amt">${money(i.fee)}</td></tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Exam Fee Receipt ${esc(p.receiptNo ?? p.id)}</title><style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12.5px; }
  .page { width: 186mm; margin: 0 auto; border: 2px solid #111; padding: 6mm 7mm; }
  .head { display: grid; grid-template-columns: 26mm 1fr 26mm; align-items: center; text-align: center; }
  .head img { width: 22mm; height: 22mm; object-fit: contain; }
  h1 { font-size: 19px; margin: 0; } h2 { font-size: 13.5px; margin: 2mm 0 0; } p.place { margin: 1mm 0 0; font-weight: bold; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 0 8mm; margin: 5mm 0; }
  .kv { display: grid; grid-template-columns: 30mm 3mm 1fr; padding: .7mm 0; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #333; padding: 1.4mm 2mm; text-align: left; vertical-align: top; }
  td.n, th.n { width: 10mm; text-align: center; } .amt { text-align: right; width: 30mm; }
  tr.total td { font-weight: bold; }
  .words { margin-top: 3mm; font-weight: bold; }
  .foot { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 14mm; gap: 8mm; }
  .stamp { display: inline-block; border: 2px solid #b91c1c; color: #b91c1c; font-weight: bold; padding: 1mm 3mm; }
  .gen { font-size: 10.5px; color: #444; }
</style></head><body><div class="page">
  <div class="head"><img src="${esc(logoSrc(d.college.logoUrl))}" alt="College logo" />
    <div><h1>${esc(d.college.name)}</h1>${d.college.place ? `<p class="place">${esc(d.college.place)}</p>` : ""}<h2>Examination Fee Receipt</h2><p class="place">${esc(p.purpose.label)}</p></div><span></span></div>
  <div class="meta">${meta.filter(([, v]) => v).map(([k, v]) => `<div class="kv"><span>${esc(k)}</span><span>:</span><b>${esc(v)}</b></div>`).join("")}</div>
  <table><thead><tr><th class="n">S.No</th><th>Subject Code</th><th>Subject Name</th><th class="amt">Fee (Rs.)</th></tr></thead>
    <tbody>${rows}${p.purpose.fine ? `<tr><td></td><td colspan="2">Late Fee</td><td class="amt">${money(p.purpose.fine)}</td></tr>` : ""}
    <tr class="total"><td colspan="3">Total</td><td class="amt">${money(p.amount)}</td></tr></tbody></table>
  <p class="words">${esc(rupeesInWords(p.amount))}</p>
  <div class="foot"><div>${p.refundedAmount ? `<span class="stamp">REFUNDED Rs. ${money(p.refundedAmount)}</span>` : ""}<p class="gen">Computer-generated receipt for an online payment - no signature required.</p></div>
    <div>For <b>${esc(d.college.name)}</b></div></div>
</div></body></html>`;
}
