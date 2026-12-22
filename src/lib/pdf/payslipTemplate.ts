import type { PayslipData } from "@/lib/payroll/payslip";
import { rupeesInWords } from "./feeReceiptTemplate";
import { logoSrc } from "./logo";

// Payslip, A4 portrait, one page, laid out like the college's printed pay slip: grey title band with the
// college name, "Pay Slip for the month of <Month - Year>", the person (left) and PAN / PF / UAN / ESI / bank (right) in
// a box, then BASIC SALARY | EARNED SALARY | DEDUCTIONS side by side with the totals, "Net Pay :" in figures and words and
// "Authorised Signature". "Preview - not released" across the top until the month is released.

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const inr = (n: number) => n.toLocaleString("en-IN");
const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const monthTitle = (m: string) => {
  const d = new Date(`${m}-01T00:00:00Z`);
  return `${d.toLocaleString("en-IN", { month: "long", timeZone: "UTC" })} - ${d.getUTCFullYear()}`;
};
const dmy = (iso?: string) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso ?? "");

export function getPayslipHTML(d: PayslipData): string {
  const basic = d.earnings.map((e) => [e.label, e.fixed, e.earned] as const);
  const oneOffs = d.oneOffs.map((o) => [o.label, 0, o.amount] as const);
  const earnRows = [...basic, ...oneOffs];
  const dedRows = d.deductions;
  const rows = Math.max(earnRows.length, dedRows.length, 8);
  const fixedTotal = d.earnings.reduce((n, e) => n + e.fixed, 0);
  let body = "";
  for (let i = 0; i < rows; i++) {
    const e = earnRows[i], x = dedRows[i];
    body += `<tr><td>${esc(e?.[0])}</td><td class="n">${e ? inr(e[1]) : ""}</td><td>${esc(e?.[0])}</td><td class="n">${e ? inr(e[2]) : ""}</td><td>${esc(x?.label)}</td><td class="n">${x ? inr(x.amount) : ""}</td></tr>`;
  }
  const left: [string, string][] = [
    ["Employee Code", d.person.employeeCode || ""], ["Employee Name", d.person.name], ["Department", d.person.department || ""],
    ["Designation", d.person.designation || ""], ["Date of Joining", dmy(d.person.joiningDate)],
  ];
  const right: [string, string][] = [
    ["PAN", d.person.pan ?? ""], ["PF No.", ""], ["UAN", d.person.uan ?? ""], ["ESI", ""],
    ["Bank Name", d.person.bankName ?? d.person.bank ?? ""], ["Account No", d.person.account ?? ""],
  ];
  const kv = (k: string, v: string) => `<div class="kv"><span class="k">${esc(k)}</span><span class="c">:</span><span>${esc(v)}</span></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Payslip ${esc(d.month)}</title><style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12.5px; }
  .page { width: 186mm; margin: 0 auto; }
  .band { position: relative; background: #c9c9c9; border: 1.5px solid #333; text-align: center; padding: 2mm 22mm; }
  .band img { position: absolute; left: 1.5mm; top: 1.5mm; height: 11mm; width: auto; object-fit: contain; }
  .band h1 { margin: 0; font-family: "Times New Roman", Times, serif; font-size: 19px; text-transform: uppercase; }
  .band .place { font-family: "Times New Roman", Times, serif; font-size: 12px; margin-top: 1mm; }
  .title { border: 1.5px solid #333; border-top: 0; text-align: center; padding: 1.5mm 0; font-size: 14px; }
  .box { display: grid; grid-template-columns: 1.15fr 1fr; border: 1.5px solid #333; border-top: 0; padding: 2mm 2mm; }
  .kv { display: flex; min-height: 6.4mm; align-items: baseline; }
  .kv .k { width: 31mm; flex: none; } .kv .c { width: 5mm; flex: none; }
  .lop { margin-left: 14mm; }
  table { width: 100%; border-collapse: collapse; border: 1.5px solid #333; border-top: 0; }
  th { background: #c9c9c9; font-weight: normal; text-decoration: underline; padding: 2mm; border-left: 1px solid #333; }
  td { padding: 1.4mm 2mm; border-left: 1px solid #333; }
  td.n { text-align: right; font-variant-numeric: tabular-nums; }
  tbody tr:last-child td { padding-bottom: 5mm; }
  .tot td { border-top: 1.5px solid #333; border-bottom: 1.5px solid #333; font-weight: bold; }
  .netpay { display: flex; gap: 6mm; border: 1.5px solid #333; border-top: 0; padding: 1.6mm 2mm; align-items: baseline; }
  .netpay .lab { background: #c9c9c9; padding: 0 3mm; }
  .netpay .words { font-family: "Times New Roman", Times, serif; font-weight: bold; }
  .preview { margin: 0 0 3mm; padding: 2mm; text-align: center; border: 1.5px dashed #b45309; color: #b45309; font-weight: bold; }
  .note { margin-top: 3mm; color: #b91c1c; }
  .sig { margin-top: 12mm; }
  </style></head><body><div class="page">
  ${d.final ? "" : `<div class="preview">PREVIEW - this month is not released yet; figures may change</div>`}
  <div class="band"><img src="${esc(logoSrc(d.college.logoUrl))}" alt=""><h1>${esc(d.college.name)}</h1></div>
  <div class="title">Pay Slip for the month of &nbsp; ${esc(monthTitle(d.month))}</div>
  <div class="box"><div>${left.map(([k, v]) => kv(k, v)).join("")}<div class="kv"><span class="k">Pay Days</span><span class="c">:</span><span>${money(d.payDays)}</span><span class="lop">LOP Days : &nbsp;${money(d.lop)}</span></div></div><div>${right.map(([k, v]) => kv(k, v)).join("")}</div></div>
  <table><thead><tr><th colspan="2">BASIC SALARY</th><th colspan="2">EARNED SALARY</th><th colspan="2">DEDUCTIONS</th></tr></thead>
  <tbody>${body}<tr class="tot"><td>Total</td><td class="n">${money(fixedTotal)}</td><td>Total</td><td class="n">${money(d.gross)}</td><td>Total</td><td class="n">${money(d.totalDeductions)}</td></tr></tbody></table>
  <div class="netpay"><span class="lab">Net Pay :</span><span class="words">${inr(d.net)} /- ${esc(rupeesInWords(d.net))}</span></div>
  ${d.notCredited ? `<div class="note">Salary not credited: ${esc(d.notCredited)}</div>` : ""}
  ${d.onHold ? `<div class="note">Salary on hold: ${esc(d.onHold)}</div>` : ""}
  ${d.paidOn ? `<div style="margin-top:2mm">Paid on ${esc(d.paidOn)}</div>` : ""}
  <div class="sig">Authorised Signature:<span style="display:inline-block;width:48mm;border-bottom:1px solid #111;margin-left:2mm"></span></div>
  </div></body></html>`;
}
