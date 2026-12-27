import {
  assessmentRows, bfText, chunks, dayMonth, isShort, partCodesLine, periodLabel, rowSheets, wholePercent,
  type Assessment, type Book,
} from "@/lib/studentAttendance/subjectRegisterBook";

// The Subject Attendance Register as printed sheets (A4 landscape), laid out like the college's register book:
//   ATTENDANCE pages - a row per student, a column per class (date over P1, P2 ...), P / A / OD / -, Held, Att., %;
//                      under the columns No. of Abs. and No. Present (on the last sheet of the students), then empty
//                      Faculty and HOD rows to initial each class.
//   ASSESSMENT page  - Classes Held / Attended / % Attn., then the Exam Cell's internal marks setup: its components
//                      (a Mid as MID-I over its parts), Internal (theory, by the setup's rule) / Total Marks (lab),
//                      External (theory) and Remarks (left blank: results come after the semester), with Faculty /
//                      HOD / Principal signatures.
// One sheet holds every class of the dates (a Mid) side by side, up to `columnsPerPage`; the font shrinks as classes
// are added. Students who don't fit continue on the next sheet with the same columns.
// Pure: returns HTML; registerBookPdf / printing live with the page.

export interface RegisterBookInput {
  college: { name: string; address?: string; logoSrc: string };
  subject: { name: string; code?: string };
  /** "II B.Tech. CSE - A" */
  classLabel: string;
  semesterLabel: string;
  academicYear: string;
  facultyName: string;
  /** "01/12/2026 - 24/12/2026" */
  dates: string;
  /** "25/12/2026, 10:30 AM" */
  generatedAt: string;
  book: Book;
  /** The period the B/F totals cover (from the college's Excel), when any student has them. */
  broughtForward?: { from: string; to: string };
  /** The period laid out from the Excel totals (its columns are `rebuilt`, shaded grey). */
  rebuiltFrom?: { from: string; to: string };
  assessment: Assessment | null;
  columnsPerPage?: number;
  rowsPerPage?: number;
}

/** Classes on one sheet: every class of a Mid fits side by side; a longer register continues on the next sheet. */
export const COLUMNS_PER_PAGE = 60;
/** A short register still gets this many class slots (the spare ones ruled and blank). */
export const MIN_SLOTS = 20;
/** Lines of students a sheet holds (a student whose name wraps takes 2). */
export const ROWS_PER_PAGE = 32;

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
const markClass: Record<string, string> = { A: "mA", OD: "mOD", "-": "mX" };
// On Duty (official permission) is printed as a P in a circle.
const markText = (m: string) => (m === "-" ? "–" : m === "OD" ? '<span class="pc">P</span>' : m);
const num = (n: number | null) => (n == null ? "" : Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));

const STYLE = `
@page{size:A4 landscape;margin:0}
*{box-sizing:border-box}
body{margin:0;font-family:Inter,"Segoe UI",Arial,sans-serif;color:#111827;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:297mm;height:210mm;padding:9mm 10mm;display:flex;flex-direction:column;background:#fff;overflow:hidden;page-break-after:always;break-after:page}
.page:last-child{page-break-after:auto;break-after:auto}
.hd{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px;border-bottom:2px solid #111827;padding-bottom:6px}
.brand{display:flex;align-items:center;gap:10px;min-width:0}
.brand img{width:44px;height:44px;object-fit:contain;flex-shrink:0}
.cname{font-size:14px;font-weight:700;letter-spacing:.02em}
.caddr{font-size:9.5px;color:#4b5563}
.title{text-align:center}
.title h1{margin:0;font-size:17px;letter-spacing:.12em}
.title div{font-size:9.5px;color:#4b5563}
.pg{justify-self:end;text-align:right;font-size:9.5px;color:#4b5563;line-height:1.5}
.meta{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px 14px;font-size:10px;padding:6px 0 7px}
.meta span{color:#4b5563;display:block}
table.t{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed}
.t th,.t td{border-right:1px solid #9ca3af;border-bottom:1px solid #9ca3af;padding:0 2px;height:15px;font-size:8.5px;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.t tr>:first-child{border-left:1px solid #6b7280}
.t thead th{border-top:1px solid #6b7280;background:#f3f4f6;height:26px;font-weight:600}
.t thead th.rb{background:#d1d5db}
.t thead tr+tr th{border-top:0}
.t thead tr+tr>:first-child{border-left:0}
.t .k{font-size:var(--k,8.5px);padding:0 1px;text-overflow:clip}
.t thead .sub{font-weight:500;color:#4b5563}
.t tfoot th,.t tfoot td{background:#fafafa}
.t tfoot tr.sign th,.t tfoot tr.sign td{height:22px}
.t .l{text-align:left}
.t .nm{white-space:normal;overflow:visible;text-overflow:clip;line-height:1.15;padding-top:1px;padding-bottom:1px;word-break:break-word}
.c{text-align:center}
.mA{color:#b42318;font-weight:700}
.mOD{color:#1d4ed8;font-weight:700}
.pc{display:inline-block;width:1.45em;height:1.45em;line-height:1.3em;border:1.2px solid #1d4ed8;border-radius:50%;text-align:center;font-size:.85em}
.mX{color:#9ca3af}
.low{color:#b42318;font-weight:700}
.key{display:flex;justify-content:space-between;gap:16px;font-size:9px;color:#374151;padding-top:6px}
.grow{flex-grow:1}
.signs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:48px;font-size:10.5px;padding:0 24px}
.signs div{border-top:1px solid #111827;padding-top:5px;text-align:center}
.signs span{color:#4b5563}
`;

function header(i: RegisterBookInput, heading: string, page: number, pages: number): string {
  return `<div class="hd">
<div class="brand"><img src="${esc(i.college.logoSrc)}" alt=""><div><div class="cname">${esc(i.college.name)}</div>${i.college.address ? `<div class="caddr">${esc(i.college.address)}</div>` : ""}</div></div>
<div class="title"><h1>${esc(heading)}</h1><div>Subject Attendance Register</div></div>
<div class="pg">Page ${page} of ${pages}<br>Generated ${esc(i.generatedAt)}</div>
</div>
<div class="meta">
<div><span>Subject</span><b>${esc(i.subject.name)}${i.subject.code ? ` (${esc(i.subject.code)})` : ""}</b></div>
<div><span>Class</span><b>${esc(i.classLabel || "-")}</b></div>
<div><span>Semester</span><b>${esc(i.semesterLabel || "-")}</b></div>
<div><span>Academic Year</span><b>${esc(i.academicYear || "-")}</b></div>
<div><span>Faculty</span><b>${esc(i.facultyName || "-")}</b></div>
<div><span>Dates</span><b>${esc(i.dates)}</b></div>
</div>`;
}

function attendancePage(i: RegisterBookInput, [c0, c1]: [number, number], [r0, r1]: [number, number], lastRows: boolean, startNo: number, page: number, pages: number): string {
  const { book } = i;
  const cols = book.columns.slice(c0, c1);
  const n = cols.length;
  // One sheet holds every class of a Mid side by side (up to `columnsPerPage`): Sl + Regd + Name, B/F (when any) and
  // Held / Att. / % take a fixed share, the classes split the rest. A short register keeps at least MIN_SLOTS slots, so
  // its cells keep the same size and the spare ones stay ruled and blank, like the book's. The more classes, the
  // smaller the marks (and the date stacks day / month / period).
  const bf = book.hasBf;
  const fixed = 2.5 + 7.5 + 15 + (bf ? 3.5 : 0) + 3 + 3 + 3.5;
  const per = Math.max(n, MIN_SLOTS);
  const w = ((100 - fixed) / per).toFixed(3);
  const filler = per - n;
  const fs = per <= 24 ? 8.5 : per <= 36 ? 7.5 : per <= 48 ? 6.8 : 6.2;
  const stacked = per > 24;
  const bfTo = i.broughtForward ? `<div class="sub">to ${esc(dayMonth(i.broughtForward.to))}</div>` : "";
  const dateHead = (c: { date: string; periodNumber: number | null; labBatch?: string; rebuilt?: boolean }) => (stacked
    ? `<div>${esc(c.date.slice(8, 10))}</div><div>${esc(c.date.slice(5, 7))}</div><div class="sub">${esc(periodLabel(c.periodNumber))}</div>`
    : `<div>${esc(dayMonth(c.date))}</div><div class="sub">${esc(periodLabel(c.periodNumber))}</div>`)
    + (c.labBatch ? `<div class="sub">${esc(c.labBatch)}</div>` : "");
  const head = `<th style="width:2.5%">Sl.<br>No.</th><th class="l" style="width:7.5%">Regd. No</th><th class="l" style="width:15%">Name</th>`
    + (bf ? `<th class="c" style="width:3.5%"><div>B/F</div>${bfTo}</th>` : "")
    + cols.map((c) => `<th class="c k${c.rebuilt ? " rb" : ""}" style="width:${w}%">${dateHead(c)}</th>`).join("")
    + `<th style="width:${w}%"></th>`.repeat(filler)
    + `<th class="c" style="width:3%">Held</th><th class="c" style="width:3%">Att.</th><th class="c" style="width:3.5%">%</th>`;
  const blank = "<td></td>".repeat(filler);
  const body = book.rows.slice(r0, r1).map((r, k) =>
    `<tr><td class="c">${startNo + k}</td><td>${esc(r.rollNumber || "-")}</td><th class="l nm" scope="row" style="font-weight:500">${esc(r.name)}</th>`
    + (bf ? `<td class="c">${esc(bfText(r.bf))}</td>` : "")
    + r.marks.slice(c0, c1).map((m) => `<td class="c k ${markClass[m] ?? ""}">${markText(m)}</td>`).join("")
    + blank
    + `<td class="c">${r.held}</td><td class="c">${r.attended}</td><td class="c${isShort(r.percent) ? " low" : ""}">${wholePercent(r.percent)}</td></tr>`).join("");
  const foot = (label: string, cells: string[], cls = "") =>
    `<tr${cls ? ` class="${cls}"` : ""}><td></td><td></td><th class="l" scope="row">${label}</th>${bf ? "<td></td>" : ""}${cells.map((v) => `<td class="c">${v}</td>`).join("")}${blank}<td></td><td></td><td></td></tr>`;
  const counts = lastRows
    ? foot("No. of Abs.", book.absentByColumn.slice(c0, c1).map((a) => (a ? `<span class="mA">${a}</span>` : "0")))
      + foot("No. Present", book.presentByColumn.slice(c0, c1).map(String))
    : "";
  const signs = foot("Initials · Faculty", cols.map(() => ""), "sign") + foot("Initials · HOD", cols.map(() => ""), "sign");
  return `<div class="page">${header(i, "ATTENDANCE", page, pages)}
<table class="t" style="--k:${fs}px"><thead><tr>${head}</tr></thead><tbody>${body}</tbody><tfoot>${counts}${signs}</tfoot></table>
<div class="key"><span><b>P1, P2…</b> Period · <b>P</b> Present · <b class="mA">A</b> Absent · <b class="mOD"><span class="pc">P</span></b> Official Permission (counted present) · <b class="mX">–</b> Not registered${bf ? `${i.broughtForward ? ` · <b>B/F</b> attended / held ${esc(dayMonth(i.broughtForward.from))} – ${esc(dayMonth(i.broughtForward.to))}` : " · <b>B/F</b> attended / held before the app"} (college's Excel), counted in Held, Att. and %` : ""}${i.rebuiltFrom ? ` · <b style="background:#d1d5db;padding:0 2px">Grey dates</b> ${esc(dayMonth(i.rebuiltFrom.from))} – ${esc(dayMonth(i.rebuiltFrom.to))} laid out from the college's Excel totals (real absent dates not recorded)` : ""}</span><span>Below 75% in red</span></div>
</div>`;
}

/** The key's words for the marks: " Mid marks from the frozen Mid sheets (AB = absent). CIE: units 1, 2 of 5 submitted." */
function marksKey(a: RegisterBookInput["assessment"]): string {
  const codes = partCodesLine(a?.groups ?? []);
  const parts = [...(codes ? [`${codes}`] : []), ...(a?.notes ?? [])].map((n) => `${n}.`);
  return parts.length > 0 ? ` ${parts.map(esc).join(" ")}` : "";
}

const withMax = (name: string, max: number | null | undefined) => `${esc(name)}${max != null ? ` (${num(max)})` : ""}`;

/**
 * The Assessment sheet, laid out from the Exam Cell's setup (subjectRegisterBook.ts): "Internal Marks" over its
 * columns (a Mid group "MID-I" over its parts and the Mid itself), then
 *   theory - "Marks / Grade" over Internal (+ its rule) | External | Remarks
 *   lab    - Total Marks inside Internal Marks, then Remarks
 */
function assessmentPage(i: RegisterBookInput, [r0, r1]: [number, number], last: boolean, page: number, pages: number): string {
  const a = i.assessment;
  const groups = a?.groups?.length ? a.groups : [{ label: null, columns: [{ id: "internal", name: "Internal Marks", maxMarks: null, values: {} }] }];
  const rows = assessmentRows(i.book, a ? { ...a, groups } : null).slice(r0, r1);
  const lab = a?.kind === "LAB";
  const total = a?.total ?? null;
  const external = !lab ? a?.external ?? null : null;
  const markCount = groups.reduce((n, g) => n + g.columns.length, 0);
  const deep = groups.some((g) => g.label);
  const depth = deep ? 3 : 2;
  // Internal Marks spans its columns (+ Total Marks on a lab); theory's Marks / Grade spans Internal, External, Remarks.
  const internalSpan = markCount + (lab && total ? 1 : 0);
  const gradeSpan = lab ? 0 : (total ? 1 : 0) + (external ? 1 : 0) + 1;
  const fixed = [4, 11, 17, 5, 5, 5];
  const left = 100 - fixed.reduce((n, w) => n + w, 0);
  const remarksW = 8, totalW = total ? (total.formula ? 11 : 6) : 0, externalW = external ? 6 : 0;
  const markW = (left - remarksW - totalW - externalW) / Math.max(1, markCount);
  const cols = [...fixed, ...Array(markCount).fill(markW), ...(total ? [totalW] : []), ...(external ? [externalW] : []), remarksW];
  const colgroup = `<colgroup>${cols.map((w) => `<col style="width:${w.toFixed(3)}%">`).join("")}</colgroup>`;
  const rs = (n: number) => (n > 1 ? ` rowspan="${n}"` : "");
  const wrap = ' style="white-space:normal"';
  const totalTh = (span: number) => total
    ? `<th class="c"${rs(span)}${wrap}>${withMax(total.name, total.maxMarks)}${total.formula ? `<br><span class="sub">(${esc(total.formula)})</span>` : ""}</th>`
    : "";
  const externalTh = (span: number) => (external ? `<th class="c"${rs(span)}>${withMax("External", external.maxMarks)}</th>` : "");
  const remarksTh = (span: number) => `<th class="c"${rs(span)}>Remarks</th>`;

  const row1 = `<th${rs(depth)}>Sl. No.</th><th class="l"${rs(depth)}>Regd. No</th><th class="l"${rs(depth)}>Name</th>`
    + `<th class="c"${rs(depth)}${wrap}>Classes Held</th><th class="c"${rs(depth)}>Attended</th><th class="c"${rs(depth)}>% Attn.</th>`
    + `<th class="c" colspan="${internalSpan}">Internal Marks</th>`
    + (lab ? remarksTh(depth) : `<th class="c" colspan="${gradeSpan}">Marks / Grade</th>`);
  const row2 = groups.map((g) => (g.label
    ? `<th class="c" colspan="${g.columns.length}">${esc(g.label)}</th>`
    : g.columns.map((c) => `<th class="c"${rs(depth - 1)}${wrap}>${withMax(c.name, c.maxMarks)}</th>`).join(""))).join("")
    + (lab ? totalTh(depth - 1) : totalTh(depth - 1) + externalTh(depth - 1) + remarksTh(depth - 1));
  const row3 = deep ? groups.filter((g) => g.label).flatMap((g) => g.columns.map((c) => `<th class="c"${wrap}>${withMax(c.name, c.maxMarks)}</th>`)).join("") : "";
  const head = `<tr>${row1}</tr><tr>${row2}</tr>${deep ? `<tr>${row3}</tr>` : ""}`;

  const cell = (m: number | "AB" | null) => (m === "AB" ? "AB" : num(m));
  const body = rows.map((r, k) =>
    `<tr><td class="c">${r0 + k + 1}</td><td>${esc(r.rollNumber || "-")}</td><th class="l nm" scope="row" style="font-weight:500">${esc(r.name)}</th>`
    + `<td class="c">${r.held}</td><td class="c">${r.attended}</td><td class="c${isShort(r.percent) ? " low" : ""}">${wholePercent(r.percent)}</td>`
    + r.cells.map((m) => `<td class="c">${cell(m)}</td>`).join("")
    + (total ? `<td class="c" style="font-weight:600">${num(r.total)}</td>` : "")
    + (external ? "<td></td>" : "")
    + "<td></td></tr>").join("");
  const below = i.book.rows.filter((r) => isShort(r.percent)).length;
  const after = lab ? "Remarks are filled in by hand." : external ? "External and Remarks are filled in after the results." : "Remarks are filled in by hand.";
  const tail = last
    ? `<div class="key"><span>% Attn. from the attendance pages (official permission counted present).${marksKey(a)} Internal marks are printed once submitted; ${after}</span><span><b>${below}</b> student${below === 1 ? "" : "s"} below 75%</span></div>
<div class="grow"></div>
<div class="signs"><div><b>Faculty</b><br><span>${esc(i.facultyName || "")}</span></div><div><b>HOD</b><br><span>&nbsp;</span></div><div><b>Principal</b><br><span>&nbsp;</span></div></div>`
    : "";
  return `<div class="page">${header(i, "ASSESSMENT", page, pages)}
<table class="t">${colgroup}<thead>${head}</thead><tbody>${body}</tbody></table>${tail}</div>`;
}

/** Every sheet's body (`<div class="page">...`), in order: attendance sheets, then the Assessment sheet(s). */
export function registerBookPages(i: RegisterBookInput): string[] {
  const colPages = chunks(i.book.columns.length, i.columnsPerPage ?? COLUMNS_PER_PAGE);
  // By lines, not students: a long name wraps to 2 lines, so its sheet holds fewer students.
  const rowPages = rowSheets(i.book.rows.map((r) => r.name), i.rowsPerPage ?? ROWS_PER_PAGE);
  const pages = colPages.length * rowPages.length + rowPages.length;
  const out: string[] = [];
  let p = 0;
  for (const cols of colPages) {
    rowPages.forEach((rows, k) => { out.push(attendancePage(i, cols, rows, k === rowPages.length - 1, rows[0] + 1, ++p, pages)); });
  }
  rowPages.forEach((rows, k) => { out.push(assessmentPage(i, rows, k === rowPages.length - 1, ++p, pages)); });
  return out;
}

/** A whole HTML document of the given sheets (one for printing, or one per sheet for the PDF). */
export function registerBookDocument(title: string, pages: string[]): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body>${pages.join("")}</body></html>`;
}
