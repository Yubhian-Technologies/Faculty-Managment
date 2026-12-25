import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { fetchCollegeLogoUrl, logoSrc } from "@/lib/pdf/logo";

// The college's printed "Leave Application" form, filled in for one approved leave. A4 landscape, one page.
// Anything the app doesn't hold (Leave Address, signatures) is left blank to be written by hand.

export interface LeaveApplicationReport {
  collegeName: string;
  place: string;
  date: string;
  name: string;
  designation: string;
  department: string;
  phone: string;
  from: string;
  to: string;
  days: number;
  purpose: string;
  /** The leave type chosen when applying (Casual Leave, On Duty, ...). */
  leaveCategory: string;
  /** The Leave Address typed when applying (the Place of Visit for On Duty). */
  leaveAddress: string;
  // One row per covered period: the class (year - course - semester - branch - section), the applicant's subject, the
  // period and its time, and who covers it (name, department, their own subject).
  adjustments: { name: string; date: string; className: string; subject: string; period: string; time: string; toDepartment: string; toSubject: string; status: string }[];
  credit: { EL: number | null; SL: number | null; CL: number | null };
  balance: { EL: number | null; SL: number | null; CL: number | null };
  /** The college's own logo (Firebase Storage); the default Vishnu logo when absent. */
  logoUrl?: string;
  approvedByName: string;
  approvedByDesignation: string;
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function getLeaveApplicationHTML(d: LeaveApplicationReport): string {
  const title = d.place && !d.collegeName.toLowerCase().includes(d.place.toLowerCase())
    ? `${d.collegeName} :: ${d.place}`
    : d.collegeName;
  const autonomous = !/university|autonomous/i.test(d.collegeName);
  const rowCount = d.adjustments.length;
  const adjustments = Array.from({ length: rowCount }, (_, i) => {
    const a = d.adjustments[i];
    return `<tr class="wr"><td class="c">${a ? i + 1 : ""}</td><td class="c">${esc(a?.date)}</td><td>${esc(a?.className)}</td><td>${esc(a?.subject)}</td><td class="c">${esc([a?.period, a?.time].filter(Boolean).join(" "))}</td><td>${esc(a?.name)}</td><td>${esc(a?.toDepartment)}</td><td>${esc(a?.toSubject)}</td></tr>`;
  }).join("");
  const num = (n: number | null) => (n === null ? "" : esc(n));
  const counts = (row: LeaveApplicationReport["credit"]) =>
    (["EL", "SL", "CL"] as const).map((k) => `<td class="c">${num(row[k])}</td>`).join("");

  return `<!doctype html><html><head><meta charset="utf-8"><title>Leave Application</title><style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000; font-size: 14px; }
  .page { width: 297mm; padding: 12mm 14mm; background: #fff; }
  .head { position: relative; padding: 0; min-height: 20mm; text-align: center; font-family: "Times New Roman", Times, serif; font-weight: bold; color: #000; }
  .head .logo { position: absolute; left: 0; top: 0; max-width: 27mm; max-height: 24mm; }
  .head .college { font-size: 24px; text-transform: uppercase; }
  .head .auto { font-size: 19px; margin-top: 1mm; }
  .head .form { font-family: Arial, Helvetica, sans-serif; font-size: 18px; margin-top: 1mm; text-decoration: underline; }
  .date { margin: 2mm 0 2mm 80%; min-height: 6mm; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  td { border: 1px solid #000; padding: 2.2mm 2.5mm; vertical-align: top; overflow-wrap: anywhere; }
  td.c { text-align: center; }
  .k { display: inline-block; width: 30mm; }
  .work { min-height: 58mm; }
  .noadj { text-align: center; padding: 8mm 0; font-size: 14px; }
  .wtitle { font-weight: bold; margin-bottom: 2mm; }
  table.wt td { padding: 1.5mm 2mm; font-size: 12px; }
  table.wt th { border: 1px solid #000; padding: 1.5mm 2mm; font-size: 12px; font-weight: bold; text-align: center; }
  tr.wr td { height: 8mm; }
  .foot td { height: 10mm; }
  .appr { vertical-align: middle; padding-left: 6mm; line-height: 1.6; }
  .blue { color: #000; font-weight: bold; }
  </style></head><body><div class="page">
  <div class="head">
    <img class="logo" src="${logoSrc(d.logoUrl)}" alt="" />
    <div class="college">${esc(title)}</div>
    ${autonomous ? `<div class="auto">(AUTONOMOUS)</div>` : ""}
    <div class="form">Leave Application</div>
  </div>
  <div class="date">Date : ${esc(d.date)}</div>
  <table>
    <colgroup><col style="width:18%"><col style="width:15%"><col style="width:15%"><col style="width:17%"><col style="width:35%"></colgroup>
    <tr><td colspan="4"><span class="k">Name</span>: ${esc(d.name)}</td><td rowspan="2">Leave Category : ${esc(d.leaveCategory)}</td></tr>
    <tr><td colspan="4"><span class="k">Designation</span>: ${esc(d.designation)}</td></tr>
    <tr><td colspan="4"><span class="k">Department</span>: ${esc(d.department)}</td><td rowspan="2">Leave Address : ${esc(d.leaveAddress)}</td></tr>
    <tr><td rowspan="2">Period of Leave</td><td class="c">From</td><td class="c">To</td><td class="c">Days</td></tr>
    <tr><td class="c">${esc(d.from)}</td><td class="c">${esc(d.to)}</td><td class="c">${esc(d.days)}</td><td>Ph. No. : ${esc(d.phone)}</td></tr>
    <tr><td colspan="5">Purpose : ${esc(d.purpose)}</td></tr>
    <tr><td colspan="5" class="work">
      <div class="wtitle">Work Adjustment :</div>
      ${d.adjustments.length === 0 ? `<div class="noadj">No Classes to be Adjusted</div>` : `<table class="wt">
        <colgroup><col style="width:5%"><col style="width:10%"><col style="width:22%"><col style="width:13%"><col style="width:12%"><col style="width:14%"><col style="width:9%"><col style="width:15%"></colgroup>
        <tr><th rowspan="2">S.No</th><th rowspan="2">Date</th><th rowspan="2">Class<br><span style="font-weight:normal">(Year - Course - Sem - Branch - Section)</span></th><th rowspan="2">Subject</th><th rowspan="2">Period &amp; Time</th><th colspan="3">Work Adjusted To</th></tr>
        <tr><th>Faculty</th><th>Dept.</th><th>Subject</th></tr>
        ${adjustments}
      </table>`}
    </td></tr>
  </table>
  <table class="foot" style="margin-top:-1px">
    <colgroup><col style="width:29%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:47%"></colgroup>
    <tr><td>No. of Days : ${esc(d.days)}</td><td class="c">EL</td><td class="c">SL</td><td class="c">CL</td><td rowspan="3" class="appr"><span class="blue">Approved by :</span><br>${esc(d.approvedByName)}${d.approvedByDesignation ? `<br>${esc(d.approvedByDesignation)}` : ""}</td></tr>
    <tr><td>Leave at credit</td>${counts(d.credit)}</tr>
    <tr><td>Balance</td>${counts(d.balance)}</tr>
  </table>
  </div></body></html>`;
}

export async function downloadLeaveApplication(requestId: string): Promise<void> {
  const res = await fetch(`/api/leave/applications/${requestId}/report`, { cache: "no-store" });
  const body = (await res.json().catch(() => ({}))) as { report?: LeaveApplicationReport; error?: string };
  if (!res.ok || !body.report) throw new Error(body.error ?? "Unable to download the leave application.");
  const d = { ...body.report, logoUrl: await fetchCollegeLogoUrl() };
  const safe = `${d.name}-${d.from}`.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  await renderHtmlToPdf(getLeaveApplicationHTML(d), `leave-application-${safe}.pdf`, { landscape: true, fitOnePage: true });
}
