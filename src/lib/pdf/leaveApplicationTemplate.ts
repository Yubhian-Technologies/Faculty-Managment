import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { fetchCollegeLogoUrl, logoSrc } from "@/lib/pdf/logo";

// The college's printed "Leave Application" form, filled in for one approved leave. A4 landscape, one page.
// Anything the app doesn't hold (Leave Address, signatures) is left blank to be written by hand.

export interface LeaveApplicationReport {
  collegeName: string;
  logoUrl?: string;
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
  adjustments: { name: string; date: string; period: string; status: string }[];
  credit: { EL: number | null; SL: number | null; CL: number | null };
  balance: { EL: number | null; SL: number | null; CL: number | null };
  principalName: string;
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function getLeaveApplicationHTML(d: LeaveApplicationReport): string {
  const title = d.place && !d.collegeName.toLowerCase().includes(d.place.toLowerCase())
    ? `${d.collegeName} :: ${d.place}`
    : d.collegeName;
  const autonomous = !/university|autonomous/i.test(d.collegeName);
  const rowCount = Math.max(4, d.adjustments.length);
  const adjustments = Array.from({ length: rowCount }, (_, i) => {
    const a = d.adjustments[i];
    return `<div class="adj"><span>${i + 1}) ${esc(a?.name)}</span><span>${esc(a?.date)}</span><span>${esc(a?.period)}</span><span>${esc(a?.status)}</span></div>`;
  }).join("");
  const num = (n: number | null) => (n === null ? "" : esc(n));
  const counts = (row: LeaveApplicationReport["credit"]) =>
    (["EL", "SL", "CL"] as const).map((k) => `<td class="c">${num(row[k])}</td>`).join("");

  return `<!doctype html><html><head><meta charset="utf-8"><title>Leave Application</title><style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 14px; }
  .page { width: 297mm; padding: 12mm 14mm; background: #fff; }
  .head { position: relative; padding: 0 30mm; min-height: 24mm; text-align: center; font-family: "Times New Roman", Times, serif; font-weight: bold; color: #2b4a8b; }
  .head .logo { position: absolute; left: 0; top: 0; max-width: 27mm; max-height: 24mm; }
  .head .college { font-size: 24px; text-transform: uppercase; }
  .head .auto { font-size: 19px; margin-top: 1mm; }
  .head .form { font-family: Arial, Helvetica, sans-serif; font-size: 18px; margin-top: 1mm; text-decoration: underline; }
  .date { margin: 2mm 0 2mm 80%; min-height: 6mm; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  td { border: 1px solid #555; padding: 2.2mm 2.5mm; vertical-align: top; overflow-wrap: anywhere; }
  td.c { text-align: center; }
  .k { display: inline-block; width: 30mm; }
  .work { height: 58mm; }
  .adj, .adjhead { display: grid; grid-template-columns: 42% 19% 24% 15%; gap: 0; }
  .adjhead { grid-template-columns: 27% 22% 19% 17% 15%; }
  .adj { margin-top: 3.5mm; min-height: 5mm; padding-left: 0; }
  .adj span { padding-right: 2mm; }
  .sign { text-align: center; margin-top: 6mm; padding-left: 18%; }
  .foot td { height: 10mm; }
  .blue { color: #2b4a8b; font-weight: bold; }
  </style></head><body><div class="page">
  <div class="head">
    <img class="logo" src="${logoSrc(d.logoUrl)}" alt="College logo" />
    <div class="college">${esc(title)}</div>
    ${autonomous ? `<div class="auto">(AUTONOMOUS)</div>` : ""}
    <div class="form">Leave Application</div>
  </div>
  <div class="date">Date : ${esc(d.date)}</div>
  <table>
    <colgroup><col style="width:18%"><col style="width:15%"><col style="width:15%"><col style="width:17%"><col style="width:35%"></colgroup>
    <tr><td colspan="4"><span class="k">Name</span>: ${esc(d.name)}</td><td rowspan="4">Leave Address :</td></tr>
    <tr><td colspan="4"><span class="k">Designation</span>: ${esc(d.designation)}</td></tr>
    <tr><td colspan="4"><span class="k">Department</span>: ${esc(d.department)}</td></tr>
    <tr><td rowspan="2">Period of Leave</td><td class="c">From</td><td class="c">To</td><td class="c">Days</td></tr>
    <tr><td class="c">${esc(d.from)}</td><td class="c">${esc(d.to)}</td><td class="c">${esc(d.days)}</td><td>Ph. No. : ${esc(d.phone)}</td></tr>
    <tr><td colspan="5">Purpose : ${esc(d.purpose)}</td></tr>
    <tr><td colspan="5" class="work">
      <div class="adjhead"><span>Work Adjustment :</span><span>Name</span><span>Date</span><span>Period</span><span>Status</span></div>
      ${adjustments}
      <div class="sign">Signature of the Employee</div>
    </td></tr>
  </table>
  <table class="foot" style="margin-top:-1px">
    <colgroup><col style="width:29%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:47%"></colgroup>
    <tr><td>No. of Days : ${esc(d.days)}</td><td class="c">EL</td><td class="c">SL</td><td class="c">CL</td><td class="blue">Recommended / Not Recommended</td></tr>
    <tr><td>Leave at credit</td>${counts(d.credit)}<td><span class="blue">Dept. Head :</span></td></tr>
    <tr><td>Balance</td>${counts(d.balance)}<td><span class="blue">PRINCIPAL :</span> ${esc(d.principalName)}</td></tr>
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
