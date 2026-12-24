import qrcode from "qrcode-generator";
import { EXAM_HEADER_STYLE, examHeaderHTML } from "@/lib/pdf/examHeader";
import { renderHtmlToPdf, renderHtmlToPdfBlob } from "@/lib/pdf/htmlToPdf";
import type { StudentProfile } from "@/lib/studentProfile/assemble";
import { cgpaStanding } from "@/lib/studentProfile/standing";

// The Student Profile PDF (A4 portrait, built in the browser). Layout:
//   letterhead -> identity card (photo | details | QR) -> "At a Glance" figures ->
//   1 Personal Details  2 Academic Performance (results, backlogs, Mid marks, internal marks, CIE)
//   3 Attendance  4 Mentoring  5 Other Records (certificates, permissions, fees)
// Every year / semester is written "I Year / I Sem". Mid marks: one row per subject, a column per Mid.
// Data: GET /api/college/students/[id]/profile (lib/studentProfile/assemble.ts).

export interface StudentProfilePdfData {
  profile: StudentProfile;
  college: { name: string; logoUrl: string | null };
  issuedBy: { name: string; role: string };
  verification: { code: string; url: string };
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const dmy = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);
const istDateTime = (iso: string) => { const t = new Date(Date.parse(iso) + 5.5 * 3600_000).toISOString(); return `${dmy(t.slice(0, 10))}, ${t.slice(11, 16)}`; };
const num = (n: number | null | undefined, d = 2) => (n == null ? "-" : Number(n).toFixed(d));
const pct = (n: number | null | undefined) => (n == null ? "-" : `${n.toFixed(2)}%`);
const rupee = (n: number) => `Rs. ${Math.round(n).toLocaleString("en-IN")}`;
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];
const roman = (n: number | null | undefined) => (n ? ROMAN[n] ?? String(n) : "");
const FR_LABEL: Record<string, string> = { NOT_RELEASED: "Not Released", PARTIALLY_RELEASED: "Partially Released", FULLY_RELEASED: "Fully Released" };
const titleCase = (t: string) => t.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** "I Year / I Sem" from the course semester number (1..8) - the year and the place in it when known, else 2 a year. */
export function yearSem(semester: number | null | undefined, year?: number | null, inYear?: number | null): string {
  if (!semester && !year) return "-";
  const y = year ?? (semester ? Math.ceil(semester / 2) : null);
  let s = inYear ?? null;
  if (s == null && semester) s = y && semester - (y - 1) * 2 >= 1 && semester - (y - 1) * 2 <= 2 ? semester - (y - 1) * 2 : ((semester - 1) % 2) + 1;
  return `${roman(y)} Year${s ? ` / ${roman(s)} Sem` : ""}`;
}

/** "CAT-A(FR)", "CAT-A(NFR)", "CAT-B(MGT)" (Management), "CAT-A(SPOT)" (Spot pays Category A's fee); "CAT-A" when
 *  FR / NFR is not known yet (no fee raised); "-" when the category is not known. */
export function categoryLabel(c: StudentProfile["student"]["feeCategory"]): string {
  if (!c) return "-";
  if (c.category === "SPOT") return "CAT-A(SPOT)";
  if (c.category === "B") return "CAT-B(MGT)";
  return c.funding ? `CAT-A(${c.funding})` : "CAT-A";
}

/** The Fee Balance box: what the student still owes, and for FR what the government has not released yet. */
export function feeDues(accounts: StudentProfile["fees"]["accounts"]): { total: number; student: number; frPending: number; hasFr: boolean } | null {
  if (!accounts.length) return null;
  const student = accounts.reduce((n, a) => n + Math.max(0, a.balance), 0);
  const frPending = accounts.reduce((n, a) => n + (a.fr?.pending ?? 0), 0);
  return { total: student + frPending, student, frPending, hasFr: accounts.some((a) => !!a.fr) };
}

/** A whole percent, rounded DOWN so 74.6% never reads as 75% (the shortage line). */
export const wholePct = (n: number | null | undefined) => (n == null ? "-" : `${Math.floor(n + 1e-9)}%`);

function qr(text: string): string {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return q.createSvgTag(3, 0);
}

const section = (no: number, title: string, body: string) => `<div class="section"><h2><span class="no">${no}</span>${esc(title)}</h2>${body}</div>`;
const sub = (title: string, body: string) => `<div class="sub"><h3>${esc(title)}</h3>${body}</div>`;
const table = (head: string[], rows: string[][], widths: string[] = [], cls = "") => rows.length
  ? `<table class="t ${cls}"><thead><tr>${head.map((h, i) => `<th${widths[i] ? ` style="width:${widths[i]}"` : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`
  : "";
const none = (t: string) => `<p class="none">${esc(t)}</p>`;
const kv = (pairs: [string, string][]) => `<table class="kv">${
  Array.from({ length: Math.ceil(pairs.length / 2) }, (_, i) => pairs.slice(i * 2, i * 2 + 2)).map((pair) =>
    `<tr>${pair.map(([k, v]) => `<td class="k">${esc(k)}</td><td class="v">${v}</td>`).join("")}${pair.length < 2 ? "<td class=\"k\"></td><td class=\"v\"></td>" : ""}</tr>`).join("")
}</table>`;

export function studentProfileHTML(d: StudentProfilePdfData): string {
  const p = d.profile, s = p.student;
  const decimals = p.results?.decimals ?? 2;
  const active = p.results?.backlogs ?? [];
  const cur = p.attendance.current;
  // Still owed to the college: the student's own part plus what the government has not yet released.
  const owed = (a: (typeof p.fees.accounts)[number]) => Math.max(0, a.balance) + (a.fr?.pending ?? 0);

  // ---- identity card + at a glance
  const photo = s.photoUrl ? `<img class="photo" src="${esc(s.photoUrl)}" alt="" />` : `<div class="photo nophoto">No photo</div>`;
  const identity = kv([
    ["Regd. No", `<b>${esc(s.rollNumber || "-")}</b>`], ["Status", esc(titleCase(s.status))],
    ["Course", esc(s.course || "-")], ["Branch", esc(s.department)],
    ["Year / Section", `${roman(s.year)} Year${s.section ? ` / ${esc(s.section)}` : ""}`], ["Batch", esc(s.batch || "-")],
    ["Regulation", esc(s.regulation || "-")], ["Counsellor", esc(s.mentorName ?? "Not assigned")],
  ]);
  // At a glance: Category + Hosteller (red box) / Day Scholar (blue box) | Attendance | CGPA | Active Backlogs | Fee Balance.
  const cg = cgpaStanding(p);
  const dues = feeDues(p.fees.accounts);
  const dueLine = (k: string, v: number) => `<div class="gd"><span>${esc(k)}</span><b${v > 0 ? ' class="bad"' : ""}>${esc(rupee(v))}</b></div>`;
  const box = (k: string, v: string, note = "") => `<div class="g"><div class="gk">${esc(k)}</div><div class="gv">${v}</div>${note ? `<div class="gn">${esc(note)}</div>` : ""}</div>`;
  const glance = [
    `<div class="g ${s.hosteller ? "ghostel" : "gday"}"><div class="gk">Category</div><div class="gv">${esc(categoryLabel(s.feeCategory))}</div><div class="gh">${s.hosteller ? "Hosteller" : "Day Scholar"}</div></div>`,
    box("Attendance", cur?.total.held ? (cur.total.percent != null && cur.total.percent < 75 ? `<span class="bad">${wholePct(cur.total.percent)}</span>` : wholePct(cur.total.percent)) : "-",
      cur?.scope.label ? cur.scope.label.replace(/^Semester (\d+)/, (_, n) => yearSem(Number(n))) : ""),
    box("CGPA", cg.withheld ? `<span class="bad">Withheld</span>` : cg.cgpa != null ? num(cg.cgpa, decimals) : "-",
      cg.semester ? `${cg.withheld ? "Backlogs to clear · " : "After "}${yearSem(cg.semester, cg.year)}` : ""),
    box("Active Backlogs", active.length ? `<span class="bad">${active.length}</span>` : "0", active.length ? active.slice(0, 4).join(", ") + (active.length > 4 ? ` +${active.length - 4} more` : "") : ""),
    dues
      ? `<div class="g"><div class="gk">Fee Balance</div><div class="gv">${dues.total > 0 ? `<span class="bad">${esc(rupee(dues.total))}</span>` : esc(rupee(0))}</div>${
        dues.hasFr ? dueLine("Student Due", dues.student) + dueLine("FR Not Released", dues.frPending) : ""}</div>`
      : box("Fee Balance", "-", "No fee raised"),
  ].join("");

  // ---- 1 personal (dates as DD/MM/YYYY, the form's "(YYYY-MM-DD)" hint dropped)
  const label = (l: string) => l.replace(/\s*\((YYYY-MM-DD|DD\/MM\/YYYY)\)\s*$/i, "");
  const value = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? dmy(v.trim()) : v);
  const personal = p.personal.filter((g) => g.rows.length).map((g) => sub(g.title, kv(g.rows.map((r) => [label(r.label), esc(value(r.value))])))).join("") || none("No personal details recorded.");

  // ---- 2 academics
  const results = p.results?.semesters.length ? p.results.semesters.map((sem) => sub(
    `${yearSem(sem.semester, sem.year)}${sem.academicYear ? ` (${sem.academicYear})` : ""} - SGPA ${sem.sgpaWithheld ? "Withheld" : num(sem.sgpa, decimals)} · CGPA ${sem.cgpaWithheld ? "Withheld" : num(sem.cgpa, decimals)}`,
    table(["Code", "Subject", "Credits", "Grade", "Result"], sem.subjects.map((x) => [esc(x.code), esc(x.name), String(x.credits), `<b>${esc(x.grade)}</b>`,
      x.isPass ? (x.earlier.length ? `Passed (earlier: ${x.earlier.map((e) => `${esc(titleCase(e.examType))} ${esc(e.grade)}`).join(", ")})` : "Passed") : `<b class="bad">Backlog</b>`]), ["14%", "", "9%", "9%", "26%"]),
  )).join("") : none("No published results yet.");
  const cleared = (p.results?.semesters ?? []).flatMap((sem) => sem.subjects.filter((x) => x.isPass && x.earlier.length).map((x) => `${esc(x.code)} ${esc(x.name)} (${yearSem(sem.semester, sem.year)})`));
  const backlogs = kv([["Active Backlogs", active.length ? `<b class="bad">${esc(active.join(", "))}</b>` : "None"], ["Cleared Backlogs", cleared.length ? cleared.join("; ") : "None"]]);

  // Mid marks: grouped by year / semester, one row per subject, one column per Mid.
  const mids = p.internal?.mids ?? [];
  const midGroups = new Map<string, typeof mids>();
  // A sheet that didn't record its semester takes the student's latest semester of that year (attendance ranges).
  const semOfYear = (y: number | null) => [...p.attendance.semesters].filter((a) => a.year === y).sort((a, b) => a.from.localeCompare(b.from)).pop();
  for (const m of mids) {
    const fill = m.semester ? null : semOfYear(m.year);
    const k = fill ? yearSem(fill.semester, fill.year, fill.inYear) : yearSem(m.semester, m.year);
    midGroups.set(k, [...(midGroups.get(k) ?? []), m]);
  }
  const midTables = [...midGroups.entries()].map(([k, list]) => {
    const midNos = [...new Set(list.map((m) => m.midNumber))].sort((a, b) => a - b);
    const subjects = [...new Map(list.map((m) => [m.subjectCode || m.subjectName, m])).values()];
    const cell = (m?: (typeof list)[number]) => (!m ? "-" : m.absent ? "AB" : `${m.total ?? "-"} / ${m.outOf}`);
    return sub(`Mid Marks - ${k}`, table(["Code", "Subject", ...midNos.map((n) => `Mid ${n}`)],
      subjects.map((x) => [esc(x.subjectCode), esc(x.subjectName), ...midNos.map((n) => cell(list.find((m) => (m.subjectCode || m.subjectName) === (x.subjectCode || x.subjectName) && m.midNumber === n)))]),
      ["14%", "", ...midNos.map(() => "13%")]));
  }).join("");
  const internal = (p.internal?.subjects ?? []).length ? sub("Internal Marks", table(["Code", "Subject", "Year", "Components", "Total"], (p.internal?.subjects ?? []).map((x) => [
    esc(x.subjectCode), esc(x.subjectName), x.year ? `${roman(x.year)} Year` : "-",
    x.components.map((c) => `${esc(c.name)}: ${c.marks ?? "-"}${c.maxMarks != null ? `/${c.maxMarks}` : ""}`).join(", "),
    x.total == null ? "-" : `<b>${x.total}${x.maxTotal != null ? `/${x.maxTotal}` : ""}</b>`]), ["12%", "", "9%", "", "10%"])) : "";
  const cie = p.cie.length ? sub("Continuous Internal Evaluation (CIE)", table(["Code", "Subject", "Units Submitted", "Marks"], p.cie.map((c) => [esc(c.code), esc(c.name), `${c.submittedUnits} of ${c.units.length}`, `${c.total} / ${c.submittedUnits * c.unitMarks}`]), ["14%", "", "18%", "14%"])) : "";
  const academics = sub("Semester Results", results) + sub("Backlogs", backlogs) + (midTables || sub("Mid Marks", none("No final Mid marks yet."))) + internal + cie;

  // ---- 3 attendance
  const semRows = p.attendance.semesters.filter((a) => a.held > 0);
  const semAtt = semRows.length ? sub("Semester-wise", table(["Year / Semester", "Period", "Held", "Attended", "%"], semRows.map((a) => [yearSem(a.semester, a.year, a.inYear), `${dmy(a.from)} to ${dmy(a.to)}`, String(a.held), String(a.attended), a.percent != null && a.percent < 75 ? `<b class="bad">${pct(a.percent)}</b>` : `<b>${pct(a.percent)}</b>`]), ["20%", "", "11%", "12%", "12%"])) : "";
  const curLabel = cur?.scope.label ? cur.scope.label.replace(/^Semester (\d+)/, (_, n) => yearSem(Number(n))) : "";
  const curAtt = cur && cur.subjects.length ? sub(`Subject-wise - ${curLabel}`, `${table(["Code", "Subject", "Held", "Attended", "%"], cur.subjects.map((x) => [esc(x.code), esc(x.name), String(x.held), String(x.attended), x.percent != null && x.percent < 75 ? `<b class="bad">${pct(x.percent)}</b>` : pct(x.percent)]), ["14%", "", "11%", "12%", "12%"])}<p class="total">Total: ${cur.total.attended} of ${cur.total.held} classes (${pct(cur.total.percent)})</p>`) : "";
  const life = p.lifecycle.length ? sub("Detained / Discontinued History", table(["Date", "Action", "Year / Section", "Reason", "By"], p.lifecycle.map((e) => [dmy(e.at.slice(0, 10)), esc(titleCase(e.action)), `${e.year ? `${roman(e.year)} Year` : "-"}${e.section ? ` / ${esc(e.section)}` : ""}`, esc(e.reason), esc(e.byName)]), ["13%", "14%", "16%", "", "16%"])) : "";
  const attendance = (semAtt + curAtt + life) || none("No attendance recorded yet.");

  // ---- 4 mentoring
  const mentoring = kv([["Counsellor", esc(p.mentoring.mentorName ?? "Not assigned")], ["Counsellor Meetings Held", String(p.mentoring.meetings)]])
    + p.mentoring.sections.map((m) => sub(m.title, table(m.columns, m.rows.map((r) => r.map(esc))))).join("");

  // ---- 5 other records
  const certs = sub("Certificates Issued", p.certificates.length ? table(["Certificate No", "Certificate", "Issued On", "Status"], p.certificates.map((c) => [esc(c.number), esc(c.type), dmy(c.issuedAt.slice(0, 10)), c.revoked ? `<b class="bad">Revoked</b>` : "Valid"]), ["24%", "", "16%", "12%"]) : none("No certificates issued."));
  const perms = sub("Permissions and On Duty", p.permissions.total ? `${table(["From", "To", "Category", "Title", "Status"], p.permissions.recent.map((r) => [dmy(r.from), dmy(r.to), esc(r.category), esc(r.title), esc(titleCase(r.status))]), ["12%", "12%", "20%", "", "13%"])}<p class="total">${p.permissions.total} request${p.permissions.total === 1 ? "" : "s"} in all${p.permissions.total > 10 ? " (latest 10 shown)" : ""}.</p>` : none("No permission or on-duty requests."));
  const feeAccts = p.fees.accounts;
  const hasConcession = feeAccts.some((a) => a.concession > 0);
  const hasFr = feeAccts.some((a) => a.government > 0 || !!a.fr);
  // Fee reimbursement: what the government released stands in for Paid, unless the student has a part of their own.
  const hasPaid = !hasFr || feeAccts.some((a) => !a.fr || a.studentShare > 0 || a.paid > 0);
  const feeHead = ["Academic Year", "Fee", ...(hasConcession ? ["Concession"] : []), ...(hasFr ? ["Government (FR)"] : []), ...(hasFr ? ["Released"] : []), ...(hasPaid ? ["Paid"] : []), "Balance", "FR Status"];
  const fees = sub("Fee Particulars", feeAccts.length ? table(feeHead, feeAccts.map((a) => [
    esc(a.academicYear), rupee(a.gross), ...(hasConcession ? [rupee(a.concession)] : []), ...(hasFr ? [rupee(a.government)] : []), ...(hasFr ? [a.fr ? rupee(a.fr.released) : "-"] : []), ...(hasPaid ? [rupee(a.paid)] : []),
    owed(a) > 0 ? `<b class="bad">${rupee(owed(a))}</b>` : rupee(owed(a)),
    a.fr ? `${a.fr.status === "NOT_RELEASED" ? `<b class="bad">${FR_LABEL[a.fr.status]}</b>` : FR_LABEL[a.fr.status] ?? a.fr.status}${a.fr.pending > 0 && a.fr.released > 0 ? `<br/><span class="none">${rupee(a.fr.pending)} pending</span>` : ""}` : a.funding === "NFR" ? "NFR" : "-",
  ])) : none("No fee raised."));

  const header = examHeaderHTML({ college: { name: d.college.name, logoUrl: d.college.logoUrl ?? undefined }, title: "Student Profile" });
  return `<!doctype html><html><head><meta charset="utf-8"><title>Student Profile - ${esc(s.rollNumber)}</title><style>
    ${EXAM_HEADER_STYLE}
    body { margin: 0; padding: 22px 30px; font-family: Arial, Helvetica, sans-serif; color: #1a1f36; font-size: 11px; width: 210mm; box-sizing: border-box; }
    p { margin: 3px 0; }
    .card { display: flex; gap: 14px; align-items: stretch; border: 1px solid #cbd2e1; border-radius: 6px; padding: 10px; margin-bottom: 10px; }
    .card .mid { flex: 1; min-width: 0; }
    .card .name { font-size: 16px; font-weight: bold; margin: 0 0 6px; letter-spacing: .2px; }
    .photo { width: 96px; height: 118px; object-fit: cover; border: 1px solid #cbd2e1; border-radius: 4px; flex: none; }
    .nophoto { display: flex; align-items: center; justify-content: center; color: #8a93ad; font-size: 10px; background: #f6f7fb; }
    .qr { text-align: center; font-size: 9px; color: #4b5470; width: 96px; flex: none; }
    .qr svg { width: 88px; height: 88px; }
    .glance { display: flex; gap: 8px; margin-bottom: 4px; }
    .g { flex: 1; border: 1px solid #cbd2e1; border-radius: 6px; padding: 6px 8px; background: #f6f8fd; }
    .gk { font-size: 9.5px; color: #4b5470; text-transform: uppercase; letter-spacing: .4px; }
    .gv { font-size: 15px; font-weight: bold; color: #1e3a8a; margin-top: 2px; }
    .gn { font-size: 9px; color: #6b7391; }
    .g.ghostel { background: #fdecec; border-color: #f5c2c0; }
    .g.ghostel .gh { color: #b42318; }
    .g.gday { background: #e8f0fe; border-color: #b9cdf6; }
    .g.gday .gh { color: #1d4ed8; }
    .gh { font-size: 11px; font-weight: bold; margin-top: 3px; }
    .gd { display: flex; justify-content: space-between; gap: 6px; font-size: 9px; color: #4b5470; margin-top: 1px; }
    .gv .bad, .gd .bad { color: #b42318; }
    h2 { font-size: 12.5px; margin: 16px 0 6px; padding: 5px 8px; background: #1e3a8a; color: #fff; border-radius: 3px; }
    h2 .no { display: inline-block; width: 18px; height: 18px; line-height: 18px; text-align: center; border-radius: 50%; background: #fff; color: #1e3a8a; font-size: 11px; margin-right: 8px; }
    .sub { margin-bottom: 8px; }
    h3 { font-size: 11.5px; margin: 8px 0 4px; color: #1e3a8a; border-bottom: 1px solid #dfe3ee; padding-bottom: 2px; }
    table.kv, table.t { width: 100%; border-collapse: collapse; }
    table.kv td { border: 1px solid #dfe3ee; padding: 3px 6px; vertical-align: top; }
    table.kv td.k { background: #f2f4fa; color: #4b5470; width: 18%; }
    table.kv td.v { width: 32%; font-weight: 600; word-break: break-word; }
    table.t th { background: #eef1f8; color: #2b3352; text-align: left; padding: 4px 5px; border: 1px solid #dfe3ee; font-size: 10.5px; }
    table.t td { padding: 3px 5px; border: 1px solid #dfe3ee; vertical-align: top; word-break: break-word; }
    table.t tbody tr:nth-child(even) td { background: #fafbfe; }
    .total { font-weight: bold; margin-top: 4px; }
    .bad { color: #b42318; }
    .none { color: #6b7391; font-style: italic; }
    /* Printed (with the page's top margin) at the top of every page after the first - htmlToPdf takes it out of page 1. */
    .pdf-running-header { display: flex; justify-content: space-between; gap: 12px; font-size: 9.5px; color: #4b5470; padding: 0 0 6px; margin-bottom: 10px; border-bottom: 1px solid #cbd2e1; }
    .foot { margin-top: 16px; padding-top: 6px; border-top: 1px solid #dfe3ee; font-size: 9.5px; color: #4b5470; }
  </style></head><body>
    <div class="pdf-running-header"><span>${esc(s.name)} · ${esc(s.rollNumber)}</span><span>${esc(d.college.name)} · Student Profile</span></div>
    ${header}
    <div class="card">
      ${photo}
      <div class="mid"><p class="name">${esc(s.name)}</p>${identity}</div>
      <div class="qr">${qr(d.verification.url)}<div>Scan to verify</div><div>${esc(d.verification.code)}</div></div>
    </div>
    <div class="section"><div class="glance">${glance}</div></div>
    ${section(1, "Personal Details", personal)}
    ${section(2, "Academic Performance", academics)}
    ${section(3, "Attendance", attendance)}
    ${section(4, "Counselling", mentoring)}
    ${section(5, "Other Records", certs + perms + fees)}
    ${p.missing.length ? `<p class="none">Not available when this profile was made: ${esc(p.missing.join(", "))}.</p>` : ""}
    <div class="foot">Generated on ${istDateTime(p.generatedAt)} by ${esc(d.issuedBy.name)} (${esc(d.issuedBy.role)}). Verify at ${esc(d.verification.url)}. This profile is confidential to the college and the student.</div>
  </body></html>`;
}

/** The same profile PDF as the download, shown in the browser's own viewer instead of being saved. */
export async function viewStudentProfile(d: StudentProfilePdfData, win: Window) {
  const blob = await renderHtmlToPdfBlob(studentProfileHTML(d), { pageNumbers: true });
  win.location.href = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
}

export async function downloadStudentProfile(d: StudentProfilePdfData) {
  await renderHtmlToPdf(studentProfileHTML(d), `${d.profile.student.rollNumber || d.profile.student.name}_Profile.pdf`.replace(/[^\w.-]+/g, "_"), { pageNumbers: true });
}
