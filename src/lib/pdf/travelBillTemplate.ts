import { dmy } from "@/lib/utils";
import { NA, type TravelBill } from "@/lib/eventRequests/types";

// The printed "Travelling Expenses Bill" form, drawn the way the college's own paper form is laid out: the title bar, the
// header lines, the journey table with the "Extract of the bill" column, the three certificates with the local
// conveyance table, and the Accounts / signature block at the foot. One A4 page. The same HTML is the on-screen preview
// and the PDF, so what is previewed is what is downloaded.

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const amt = (n: number | undefined) => (n === undefined || n === 0 ? NA : n.toLocaleString("en-IN"));
const day = (v: string) => (v === NA ? NA : dmy(v));
const when = (date: string, time: string) => (date === NA && time === NA ? NA : [day(date), time === NA ? "" : time].filter(Boolean).join("<br>"));

const MIN_JOURNEY_ROWS = 8;
const MIN_LOCAL_ROWS = 9;

export function getTravelBillHTML(bill: TravelBill, opts: { date: string; tourDates?: string }): string {
  const x = bill.extract;
  const journeys = bill.journeys.length ? bill.journeys : [];
  const jRows = Math.max(MIN_JOURNEY_ROWS, journeys.length);
  const lRows = Math.max(MIN_LOCAL_ROWS, bill.localConveyance.length);

  const extract: [string, string][] = [
    ["Travelling Expenses", amt(x.travellingExpenses)], ["Travelling Incidentals", amt(x.travellingIncidentals)], ["D.A. / Hotel bills", amt(x.daOrHotel)],
    ["Local conveyance", amt(x.localConveyance)], ["Telephone charges", amt(x.telephone)], ["Postage &amp; Telegrams", amt(x.postage)],
    ["Stationery", amt(x.stationery)], ["Others", amt(x.others)],
  ];

  const journeyRows = Array.from({ length: jRows }, (_, i) => {
    const j = journeys[i];
    const first = i === 0;
    const fare = j ? [j.ticketDetails === NA ? "" : esc(j.ticketDetails), j.fare ? `Rs. ${amt(j.fare)}` : ""].filter(Boolean).join("<br>") || NA : "";
    return `<tr class="body">
      <td>${j ? when(j.departureDate, j.departureTime) : ""}</td><td>${j ? when(j.arrivalDate, j.arrivalTime) : ""}</td>
      <td>${j ? esc(j.from) : ""}</td><td>${j ? esc(j.to) : ""}</td>
      <td>${fare}</td>
      <td class="c">${first ? esc(bill.daysStayed ?? NA) : ""}</td><td class="c">${first ? esc(bill.dailyAllowanceRate ? amt(bill.dailyAllowanceRate) : NA) : ""}</td>
      ${first ? `<td class="extract" rowspan="${jRows}">
        ${extract.map(([l, v]) => `<div class="ex"><span>${l}</span><span>: ${v}</span></div>`).join("")}
        <div class="ex total"><span>Total Rs.</span><span>: ${x.total.toLocaleString("en-IN")}</span></div>
      </td>` : ""}
    </tr>`;
  }).join("");

  const localRows = Array.from({ length: lRows }, (_, i) => {
    const l = bill.localConveyance[i];
    return `<tr class="lbody"><td>${l ? day(l.date) : ""}</td><td>${l ? esc(l.from) : ""}</td><td>${l ? esc(l.to) : ""}</td><td>${l ? esc(l.distance) : ""}</td><td>${l ? esc(l.mode) : ""}</td><td class="r">${l ? amt(l.farePaid) : ""}</td><td>${l ? esc(l.purpose) : ""}</td></tr>`;
  }).join("");

  return `<!doctype html><html><head><meta charset="utf-8"><title>Travelling Expenses Bill</title><style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #fff; color: #000; font-family: Arial, Helvetica, sans-serif; font-size: 11.5px; line-height: 1.35; }
  .page { width: 190mm; margin: 0 auto; padding: 4mm 0; }
  .title { text-align: center; margin: 0 0 4mm; }
  .title span { display: inline-block; background: #3f82b4; color: #fff; font-weight: 700; letter-spacing: .5px; padding: 2px 10px; border-radius: 3px; font-size: 12px; }
  .head { display: flex; justify-content: space-between; gap: 8mm; margin-bottom: 3mm; }
  .head .l { flex: 1.25; } .head .rt { flex: 1; }
  .fld { display: flex; align-items: flex-end; gap: 4px; border-bottom: 1px solid #000; min-height: 6.2mm; padding: 1px 0; }
  .fld b { font-weight: 400; white-space: nowrap; } .fld i { font-style: normal; font-weight: 700; flex: 1; text-align: left; padding-left: 4px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #000; padding: 2px 4px; vertical-align: top; }
  th { font-weight: 400; text-align: center; font-size: 10.5px; }
  .c { text-align: center; } .r { text-align: right; }
  tr.body td { height: 8.6mm; }
  .extract { padding: 0; width: 20%; }
  .ex { display: flex; justify-content: space-between; gap: 6px; padding: 2px 5px; height: 7mm; align-items: center; }
  .ex.total { border-top: 1px solid #000; margin-top: 1px; font-weight: 700; }
  .cert { margin: 3mm 0 1.5mm; }
  tr.lbody td { height: 7.2mm; }
  .foot { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 4mm; }
  .foot .l div { height: 7mm; display: flex; align-items: center; }
  .foot .rt { text-align: right; } .foot .rt div { margin-top: 14mm; }
  .foot .l b { font-weight: 400; margin-right: 6px; }
  .foot .rt b.who { display: inline-block; margin: 1mm 0 0; font-weight: 700; }
  </style></head><body><div class="page">
  <div class="title"><span>TRAVELLING EXPENSES BILL</span></div>

  <div class="head">
    <div class="l">
      <div class="fld"><b>Name of the College :</b><i>${esc(bill.collegeName)}</i></div>
      <div class="fld"><b>Tour approved by and :</b><i>${esc(bill.tourApprovedBy)}</i></div>
      <div class="fld"><b>Purpose of Journey :</b><i>${esc(bill.purposeOfJourney)}</i></div>
      <div class="fld"><b>Name of the Claimant :</b><i>${esc(bill.claimantName)}</i></div>
      <div class="fld"><b>Tour Advance drawn Rs. :</b><i>${esc(bill.tourAdvance ? amt(bill.tourAdvance) : NA)}</i></div>
    </div>
    <div class="rt">
      <div class="fld"><b>Date :</b><i>${esc(opts.date)}</i></div>
      <div class="fld"><b>Designation &amp; Category :</b><i>${esc(bill.designation)}</i></div>
      <div class="fld"><b>On :</b><i>${esc(opts.tourDates ?? NA)}</i></div>
    </div>
  </div>

  <table>
    <thead>
      <tr><th colspan="2">Date &amp; Time<br>of Journey</th><th colspan="2">Stay at<br>Place of Visit</th><th rowspan="2" style="width:19%">Train fare/<br>Bus fare with<br>PNR/Tickets Nos.</th><th rowspan="2" style="width:7%">No. of<br>days<br>stayed</th><th rowspan="2" style="width:7%">Rate of<br>D.A</th><th rowspan="2">Extract of the bill</th></tr>
      <tr><th style="width:10%">Departure</th><th style="width:10%">Arrival</th><th style="width:10%">From</th><th style="width:10%">To</th></tr>
    </thead>
    <tbody>${journeyRows}</tbody>
  </table>

  <p class="cert">1. Certified that I have not claimed this bill previously.</p>
  <p class="cert">2. Certified that I have incurred the following amounts towards local conveyance.</p>
  <table>
    <thead>
      <tr><th rowspan="2" style="width:11%">Date</th><th colspan="2">Place</th><th rowspan="2" style="width:13%">Distance</th><th rowspan="2" style="width:13%">Mode</th><th rowspan="2" style="width:12%">Fare Paid</th><th rowspan="2" style="width:20%">Purpose</th></tr>
      <tr><th style="width:15%">From</th><th style="width:15%">To</th></tr>
    </thead>
    <tbody>${localRows}</tbody>
  </table>
  <p class="cert">3. I have actually travelled in the class/mode of journey mentioned in this bill.</p>

  <div class="foot">
    <div class="l">
      <div><b>Date:</b></div><div><b>Pay Rs.</b></div><div><b>Sanctioned by :</b></div><div><b>Bill passed for Rs.</b></div><div><b>Accounts Officer</b></div>
    </div>
    <div class="rt"><div>Signature of the Employee<br><b class="who">${esc(bill.claimantName)}</b></div><div>Signature of Principal</div></div>
  </div>
  </div></body></html>`;
}
