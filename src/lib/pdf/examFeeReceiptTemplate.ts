import qrcode from "qrcode-generator";
import { logoSrc } from "@/lib/pdf/logo";
import { rupeesInWords, type FeeReceiptData } from "@/lib/pdf/feeReceiptTemplate";
import { formatDate, formatDateTime } from "@/lib/utils";

// Print-ready receipt for an online exam fee payment, laid out like the college's printed exam fee receipt:
// letterhead with the logo and Receipt No, "<Type> Examination Fee Receipt", Regd. No / Name / Branch / TXN Type /
// Date / Examination, one Particulars row (the exam line + every subject "CODE-NAME") with its amount, the late fee,
// the total and the amount in words. At the authorized signature: a "Digitally Verified" stamp with a QR that opens
// /verify-receipt (lib/examFees/receiptVerify.ts), so no hand signature is needed. The gateway's charges are never shown.

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const amt = (n: number) => `${n.toLocaleString("en-IN")} /-`;

function qrSvg(text: string): string {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return q.createSvgTag(2, 0);
}

export interface ExamFeeReceiptData extends FeeReceiptData {
  /** From the notification: "Supplementary" and "II-I B.Tech (R22) Supplementary Examination (Nov 2026)". */
  exam?: { examType: string; particulars: string } | null;
  /** The QR's link (absent on an older answer: the stamp then prints without a QR). */
  verifyUrl?: string;
}

/** "Indian Rupees Four Hundred Only" -> "Four Hundred" (the paper receipt's "Received Rupees: ..."). */
export const receivedRupees = (amount: number) => rupeesInWords(amount).replace(/^Indian Rupees /, "").replace(/ Only$/, "");

export function getExamFeeReceiptHTML(d: ExamFeeReceiptData): string {
  const p = d.payment;
  if (p.purpose.kind !== "EXAM") throw new Error("Not an exam fee payment");
  const paidAt = new Date(p.settledAt ?? p.createdAt);
  const examType = d.exam?.examType ?? "";
  const title = `${examType ? `${examType} ` : ""}Examination Fee Receipt`;
  const particulars = d.exam?.particulars || p.purpose.label;
  const subjectTotal = p.purpose.items.reduce((s, i) => s + i.fee, 0);
  const branch = d.classLine || p.studentDepartment || "";
  const mode = ["Online", p.paymentMode].filter(Boolean).join(" - ");
  const txn: [string, unknown][] = [["Order No", p.id], ["Transaction ID", p.trackingId], ["Bank Ref No", p.bankRefNo]];
  const refunded = p.refundedAmount ?? 0;
  const lines = p.purpose.items.map((i) => `<div class="sub">${esc(i.code)}-${esc(i.name)}</div>`).join("");
  const rows = [
    `<tr><td class="n">1</td><td><div class="exam">${esc(particulars)}</div>${lines}</td><td class="amt">${amt(subjectTotal)}</td></tr>`,
    p.purpose.fine ? `<tr><td class="n">2</td><td>Late Fee</td><td class="amt">${amt(p.purpose.fine)}</td></tr>` : "",
    `<tr class="total"><td></td><td class="r">TOTAL</td><td class="amt">${amt(p.amount)}</td></tr>`,
  ].join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Exam Fee Receipt ${esc(p.receiptNo ?? p.id)}</title><style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Times New Roman", Times, serif; color: #000; font-size: 13px; }
  .page { width: 186mm; margin: 0 auto; padding: 4mm 2mm 6mm; border-bottom: 1px solid #000; }
  .head { display: grid; grid-template-columns: 26mm 1fr 34mm; align-items: start; gap: 3mm; }
  .head img { width: 20mm; height: 20mm; object-fit: contain; }
  .centre { text-align: center; }
  .copy { font-size: 13px; letter-spacing: .5px; margin-bottom: 1mm; }
  h1 { font-size: 17px; margin: 0; text-transform: uppercase; }
  .title { margin-top: 2mm; font-size: 14px; text-transform: uppercase; }
  .rno { font-weight: bold; font-size: 14px; text-align: right; padding-top: 4mm; }
  .meta { display: grid; grid-template-columns: 1.25fr 1fr 1.1fr; gap: 1.2mm 4mm; margin: 4mm 0 2.5mm; text-transform: uppercase; font-size: 12.5px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #000; padding: 1.4mm 2mm; text-align: left; vertical-align: top; }
  th { font-weight: bold; text-align: center; }
  td.n, th.n { width: 14mm; text-align: center; }
  .amt { width: 30mm; text-align: left; }
  td.amt { vertical-align: middle; }
  td.r { text-align: right; }
  .exam { margin-bottom: 2.5mm; text-transform: uppercase; }
  .sub { margin: 1mm 0; text-transform: uppercase; }
  tbody tr:first-child td { height: 42mm; }
  .words { margin-top: 3mm; font-weight: bold; }
  .txn { margin-top: 1.5mm; font-size: 11px; }
  .foot { display: flex; justify-content: space-between; align-items: flex-end; gap: 6mm; margin-top: 4mm; }
  .note { font-size: 11px; max-width: 95mm; }
  .refund { display: inline-block; border: 2px solid #000; font-weight: bold; padding: 1mm 3mm; margin-bottom: 2mm; }
  .sign { text-align: center; }
  .stamp { display: inline-flex; align-items: center; gap: 2.5mm; border: 1.5px solid #1a4d2e; color: #1a4d2e; border-radius: 2mm; padding: 1.8mm 2.5mm; text-align: left; }
  .stamp svg { width: 21mm; height: 21mm; display: block; }
  .stamp b { display: block; font-family: Arial, Helvetica, sans-serif; font-size: 12.5px; letter-spacing: .4px; }
  .stamp span { display: block; font-family: Arial, Helvetica, sans-serif; font-size: 9.5px; line-height: 1.35; }
  .stamp .tick { display: inline; font-size: 13px; }
  .label { margin-top: 1.5mm; letter-spacing: .3px; }
</style></head><body><div class="page">
  <div class="head"><img src="${esc(logoSrc(d.college.logoUrl))}" alt="College logo" />
    <div class="centre">${d.copy ? `<div class="copy">${esc(d.copy)}</div>` : ""}<h1>${esc(d.college.name)}${d.college.place ? `::${esc(d.college.place)}` : ""}</h1>
      <div class="title">${esc(title)}</div></div>
    <div class="rno">Receipt No: ${esc(p.receiptNo ?? p.id)}</div></div>
  <div class="meta">
    <div>Regd. No: ${esc(p.studentRollNumber)}</div><div>Branch: ${esc(branch)}</div><div>Date: ${esc(formatDate(paidAt))}</div>
    <div>Name: ${esc(p.studentName)}</div><div>TXN Type: ${esc(mode)}</div><div>Examination: ${esc(examType || "-")}</div>
  </div>
  <table><thead><tr><th class="n">S.No</th><th>Particulars</th><th class="amt">Amount</th></tr></thead><tbody>${rows}</tbody></table>
  <p class="words">Received Rupees: ${esc(receivedRupees(p.amount))}</p>
  <div class="txn">${txn.filter(([, v]) => v).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(" &nbsp;·&nbsp; ")}</div>
  <div class="foot">
    <div>${refunded ? `<div class="refund">REFUNDED ₹${esc(refunded.toLocaleString("en-IN"))}</div>` : ""}
      <p class="note">Paid online. This receipt is digitally verified: scan the QR to check it with the college. No hand signature is needed.</p></div>
    <div class="sign"><div class="stamp">${d.verifyUrl ? qrSvg(d.verifyUrl) : ""}<div><b><span class="tick">&#10003;</span> DIGITALLY VERIFIED</b>
      <span>${esc(d.college.name)}</span><span>${esc(formatDateTime(paidAt))}</span>${d.verifyUrl ? "<span>Scan to verify</span>" : ""}</div></div>
      <div class="label">AUTHORIZED SIGNATURE</div></div>
  </div>
</div></body></html>`;
}
