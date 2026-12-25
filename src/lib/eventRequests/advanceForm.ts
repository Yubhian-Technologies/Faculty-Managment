import { dmy } from "@/lib/utils";
import type { EventRequest } from "./types";

// The Sundry / Salary Advance Requisition, laid out like the society's paper form. The details the system knows are
// filled in; the Recommended amount, the three signatures and "For Accounts Use" stay blank for the people who sign it.

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const hasAdvance = (r: EventRequest) => !!r.payload.advance;

/** A complete HTML page of the form, ready to print (A4). */
export function advanceFormHtml(r: EventRequest): string {
  const a = r.payload.advance;
  if (!a) return "";
  const raised = r.history[0]?.at ?? "";
  const rupees = `Rs. ${a.amount.toLocaleString("en-IN")}`;
  const line = (no: number, label: string, value: string) =>
    `<div class="row"><span class="l">${no}. ${label}</span><span class="c">:</span><span class="v">${esc(value)}</span></div>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Advance Requisition - ${esc(r.payload.facultyName)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: "Times New Roman", serif; color: #1c3d6e; margin: 0; }
  .sheet { border: 1px solid #1c3d6e; padding: 12mm 10mm; }
  h1 { font-size: 20px; text-align: center; margin: 0; }
  .amp { text-align: center; font-size: 18px; margin: 2px 0; }
  .sub { text-align: center; font-size: 13px; margin: 6px 0 14px; }
  h2 { font-size: 15px; text-align: center; text-decoration: underline; margin: 10px 0 14px; }
  .date { text-align: right; margin-bottom: 14px; }
  .row { display: flex; font-size: 15px; margin: 12px 0; }
  .l { width: 190px; } .c { width: 16px; } .v { flex: 1; border-bottom: 1px dotted #1c3d6e; min-height: 18px; }
  .two { display: flex; gap: 16px; } .two .row { flex: 1; }
  .sign { display: flex; justify-content: space-between; margin-top: 56px; font-size: 14px; }
  hr { border: 0; border-top: 1px solid #1c3d6e; margin: 22px -10mm; }
  .acc { text-align: center; text-decoration: underline; font-weight: bold; margin-bottom: 14px; }
  .blank { display: inline-block; border-bottom: 1px solid #1c3d6e; min-width: 150px; }
  .foot { text-align: right; margin-top: 50px; font-size: 15px; }
</style></head><body><div class="sheet">
  <h1>Dr. B.V. Raju Foundation</h1><div class="amp">&amp;</div>
  <h1>Sri Vishnu Educational Society</h1>
  <div class="sub">Vishnupur, BHIMAVARAM - 534 202</div>
  <h2>SUNDRY / SALARY ADVANCE REQUISITION</h2>
  <div class="date">Date : <b>${esc(raised ? dmy(raised.slice(0, 10)) : "")}</b></div>
  ${line(1, "College Name", a.collegeName)}
  ${line(2, "Name of the Employee", r.payload.facultyName)}
  ${line(3, "Designation", a.designation)}
  ${line(4, "Department", r.payload.department)}
  <div class="two">
    <div class="row"><span class="l">5. Advance Required</span><span class="c">:</span><span class="v">${rupees}</span></div>
    <div class="row"><span class="l" style="width:110px">Recommended</span><span class="c">:</span><span class="v">Rs.</span></div>
  </div>
  ${line(6, "Purpose", `${a.purpose} (${r.payload.title})`)}
  <div class="sign"><span>Signature of Employee</span><span>Admin / Office</span><span>Principal / Director</span></div>
  <hr>
  <div class="acc">FOR ACCOUNTS USE</div>
  <div class="row"><span>As on date, outstanding amount is Rs. <span class="blank" style="min-width:260px"></span> Cr / Dt.</span></div>
  <div class="row"><span>Amount Paid Rs. <span class="blank"></span> &nbsp; (In words <span class="blank" style="min-width:260px"></span>)</span></div>
  <div class="row"><span>Date : <span class="blank"></span></span></div>
  <div class="foot">Accounts Department</div>
</div></body></html>`;
}

/** Opens the form in a new window and starts printing. Returns false when the browser blocked the window. */
export function printAdvanceForm(r: EventRequest): boolean {
  const w = window.open("", "_blank", "width=900,height=1100");
  if (!w) return false;
  w.document.write(advanceFormHtml(r));
  w.document.close();
  w.focus();
  w.onload = () => w.print();
  setTimeout(() => { try { w.print(); } catch { /* already printed or closed */ } }, 600);
  return true;
}
