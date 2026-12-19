import { istDateKey } from "@/lib/attendance/istTime";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import type { HostelIncidentReport, HostelIncidentStudent } from "@/types/hostel";

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];
const COLLEGE_TINTS = ["#dce9f5", "#fde9d9", "#e2f0d9", "#f2e6f5", "#fef3c7"];
const COLLEGE_TEXT_COLORS = ["#1e4e79", "#9a3412", "#166534", "#6b21a8", "#92400e"];
const MONTHS_UPPER = [
  "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
  "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER",
];

function dmyDash(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
}

function dmyDot(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

function monthYearLabel(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return ym;
  const idx = Number(m[2]) - 1;
  return `${MONTHS_UPPER[idx] ?? m[2]} ${m[1]}`;
}

export function collegeShortLabel(name: string): string {
  const clean = name.trim();
  if (!clean) return "—";
  if (clean.length <= 6) return clean.toUpperCase();
  const paren = /\(([A-Za-z0-9]{2,8})\)/.exec(clean);
  if (paren) return paren[1].toUpperCase();
  const skip = new Set(["of", "the", "and", "for", "&", "in", "at"]);
  const words = clean.split(/\s+/).filter((w) => w && !skip.has(w.toLowerCase()));
  if (words.length >= 2) {
    return words.map((w) => w[0].toUpperCase()).join("").slice(0, 6);
  }
  return clean.slice(0, 6).toUpperCase();
}

export function studentsOfIncident(r: HostelIncidentReport): HostelIncidentStudent[] {
  if (Array.isArray(r.students) && r.students.length > 0) return r.students;
  return [
    {
      studentId: r.studentId,
      studentName: r.studentName,
      regdNo: r.regdNo,
      department: r.department,
      course: r.course,
      year: r.year,
      blockId: r.blockId,
      blockName: r.blockName,
      roomId: r.roomId,
      roomNo: r.roomNo,
      floor: r.floor,
      bedNo: r.bedNo,
    },
  ];
}

function formatStudentLine(s: HostelIncidentStudent): string {
  const yr = typeof s.year === "number" && s.year > 0 ? (ROMAN[s.year] ?? String(s.year)) : "";
  const meta = [yr, s.course, s.department].filter(Boolean).join(" ");
  const head = meta ? `${s.studentName} – ${meta}` : s.studentName;
  return head;
}

function formatStudentDetailsHtml(r: HostelIncidentReport): string {
  const list = studentsOfIncident(r);
  const parts: string[] = [];

  if (list.length === 1) {
    const s = list[0];
    parts.push(`<div>${esc(formatStudentLine(s))}</div>`);
    if (s.regdNo) parts.push(`<div class="sub">Reg. No. ${esc(s.regdNo)}</div>`);
    if (s.blockName) {
      parts.push(`<div class="sub">${s.roomNo ? `Resident of ${esc(s.blockName)}, Room No. ${esc(s.roomNo)}` : `Resident of ${esc(s.blockName)}`}</div>`);
    } else {
      parts.push(`<div class="sub">Hostel Resident</div>`);
    }
  } else {
    list.forEach((s, i) => {
      const reg = s.regdNo ? ` (${esc(s.regdNo)})` : "";
      parts.push(`<div>${i + 1}. ${esc(formatStudentLine(s))}${reg}</div>`);
    });
    const uniqueRooms = Array.from(
      new Set(list.map((s) => (s.blockName ? `${s.blockName}${s.roomNo ? `, Room No. ${s.roomNo}` : ""}` : "")).filter(Boolean)),
    );
    if (uniqueRooms.length === 1) {
      parts.push(`<div class="sub">All residents of ${esc(uniqueRooms[0])}.</div>`);
    } else if (uniqueRooms.length > 1) {
      parts.push(`<div class="sub">Hostel blocks: ${esc(uniqueRooms.join("; "))}</div>`);
    }
  }

  if (r.otherPersons) {
    parts.push(`<div class="sub">Other persons involved: ${esc(r.otherPersons)}</div>`);
  }

  return parts.join("");
}

const ROLE_SHORT: Record<string, string> = {
  ADMINISTRATION: "Administration",
  DEPUTY_CHIEF_WARDEN: "Dy. Chief Warden",
  PRINCIPAL: "Principal",
  VICE_PRINCIPAL: "Vice Principal",
  HOSTEL: "Hostel AO",
  SUPER_ADMIN: "Super Admin",
};

function formatActionTakenHtml(r: HostelIncidentReport): string {
  const history = Array.isArray(r.actionHistory) && r.actionHistory.length > 0 ? r.actionHistory : null;
  if (history) {
    if (history.length === 1 && history[0].byName === r.recordedByName && history[0].status === r.status) {
      const resolvedNote =
        r.status === "RESOLVED" && r.resolvedByName
          ? `<div class="sub">Resolved by ${esc(r.resolvedByName)}${r.resolvedByRole ? ` (${esc(ROLE_SHORT[r.resolvedByRole] ?? r.resolvedByRole)})` : ""}</div>`
          : "";
      return `<div class="pre">${esc(history[0].actionTaken)}</div>${resolvedNote}`;
    }
    return history
      .map((entry, idx) => {
        const byRole = entry.byRole ? ` (${ROLE_SHORT[entry.byRole] ?? entry.byRole})` : "";
        const tag = entry.status === "RESOLVED" ? " · Resolved" : "";
        const spacer = idx > 0 ? ' style="margin-top:4px;padding-top:4px;border-top:1px dashed #cbd5e1;"' : "";
        return `<div${spacer}><div class="pre">${esc(entry.actionTaken)}</div><div class="sub">— ${esc(entry.byName)}${esc(byRole)}${esc(tag)}</div></div>`;
      })
      .join("");
  }

  if (!r.actionTaken) {
    return `<div class="sub">Open — Pending action</div>`;
  }
  const resolvedNote =
    r.status === "RESOLVED" && r.resolvedByName
      ? `<div class="sub">Resolved by ${esc(r.resolvedByName)}${r.resolvedByRole ? ` (${esc(ROLE_SHORT[r.resolvedByRole] ?? r.resolvedByRole)})` : ""}</div>`
      : "";
  return `<div class="pre">${esc(r.actionTaken)}</div>${resolvedNote}`;
}

function inferPeriodLabel(
  incidents: HostelIncidentReport[],
  filterDate?: string,
  fromDate?: string,
  toDate?: string,
): string {
  if (fromDate && toDate) {
    return fromDate === toDate ? dmyDash(fromDate) : `${dmyDash(fromDate)} TO ${dmyDash(toDate)}`;
  }
  if (fromDate) return `FROM ${dmyDash(fromDate)}`;
  if (toDate) return `UP TO ${dmyDash(toDate)}`;
  if (filterDate) return dmyDash(filterDate);
  const months = Array.from(new Set(incidents.map((r) => r.date.slice(0, 7)).filter((m) => /^\d{4}-\d{2}$/.test(m)))).sort();
  if (months.length === 1) return monthYearLabel(months[0]);
  if (months.length > 1) return `${monthYearLabel(months[0])} TO ${monthYearLabel(months[months.length - 1])}`;
  return "";
}

export function buildHostelIncidentReportHTML({
  incidents,
  filterDate,
  fromDate,
  toDate,
  downloadDateIso = istDateKey(),
}: {
  incidents: HostelIncidentReport[];
  filterDate?: string;
  fromDate?: string;
  toDate?: string;
  downloadDateIso?: string;
}): string {
  const downloadDot = dmyDot(downloadDateIso);
  const period = inferPeriodLabel(incidents, filterDate, fromDate, toDate);
  const subtitle = period
    ? `CONSOLIDATED REPORT ON HOSTEL INCIDENTS – ${period}`
    : "CONSOLIDATED REPORT ON HOSTEL INCIDENTS";

  const collegeOrder: string[] = [];
  for (const r of incidents) {
    if (!collegeOrder.includes(r.collegeId)) collegeOrder.push(r.collegeId);
  }

  const recorders = Array.from(new Set(incidents.map((r) => r.recordedByName).filter(Boolean)));
  const submittedBy = recorders.length === 1 ? recorders[0] : "Dy. Chief Warden – SVES";

  const rowsHtml = incidents
    .map((r, idx) => {
      const ci = Math.max(0, collegeOrder.indexOf(r.collegeId));
      const bg = COLLEGE_TINTS[ci % COLLEGE_TINTS.length];
      const fg = COLLEGE_TEXT_COLORS[ci % COLLEGE_TEXT_COLORS.length];
      const code = collegeShortLabel(r.collegeName);
      const dateCell = r.time ? `${dmyDash(r.date)}<div class="sub">${esc(r.time)}</div>` : dmyDash(r.date);
      const descCategory = r.category ? `<div class="cat">${esc(r.category)}</div>` : "";
      const rowBg = idx % 2 === 1 ? "#f8fafc" : "#ffffff";

      return `
        <tr style="background:${rowBg}">
          <td class="c">${idx + 1}</td>
          <td class="c inst" style="background:${bg};color:${fg}">${esc(code)}</td>
          <td class="c nowrap">${dateCell}</td>
          <td>${formatStudentDetailsHtml(r)}</td>
          <td>${descCategory}<div class="pre">${esc(r.whatHappened)}</div></td>
          <td>${formatActionTakenHtml(r)}</td>
        </tr>
      `;
    })
    .join("");

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 0; font-family: Arial, Helvetica, sans-serif; color: #111827; background: #fff; }
  .page { width: 297mm; padding: 12mm 14mm; background: #fff; }
  .head { text-align: center; margin-bottom: 4px; }
  .org { font-size: 16px; font-weight: 700; color: #1b4f72; letter-spacing: 0.4px; margin: 0; }
  .title { font-size: 13.5px; font-weight: 700; color: #1b4f72; margin: 3px 0 0; letter-spacing: 0.3px; }
  .date-row { text-align: right; font-size: 11px; font-weight: 700; color: #111827; margin: 4px 0 8px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th {
    background: #1b4f72;
    color: #ffffff;
    font-size: 11px;
    font-weight: 700;
    padding: 8px 7px;
    border: 1px solid #94a3b8;
    text-align: left;
    vertical-align: middle;
  }
  th.c, td.c { text-align: center; }
  td {
    padding: 7px;
    font-size: 10.5px;
    line-height: 1.4;
    border: 1px solid #cbd5e1;
    vertical-align: top;
    word-wrap: break-word;
  }
  td.inst { font-weight: 700; font-size: 11px; vertical-align: middle; }
  .nowrap { white-space: nowrap; }
  .sub { margin-top: 2px; color: #334155; font-size: 10px; }
  .cat { font-weight: 700; font-size: 10px; color: #1b4f72; margin-bottom: 2px; }
  .pre { white-space: pre-wrap; }
  .sig-wrap { display: flex; justify-content: flex-end; margin-top: 18px; }
  .sig { text-align: right; font-size: 11px; line-height: 1.45; }
  .sig-label { font-weight: 700; margin-bottom: 14px; }
  .sig-name { font-weight: 700; color: #1b4f72; }
  .sig-role { color: #1b4f72; font-weight: 600; }
  .foot { text-align: center; margin-top: 18px; font-size: 9.5px; color: #64748b; }
</style>
</head>
<body>
  <div class="page">
    <div class="head">
      <p class="org">SRI VISHNU EDUCATIONAL SOCIETY</p>
      <p class="title">${esc(subtitle)}</p>
    </div>
    <div class="date-row">Date: ${esc(downloadDot)}</div>
    <table>
      <colgroup>
        <col style="width:4%" />
        <col style="width:7%" />
        <col style="width:10%" />
        <col style="width:24%" />
        <col style="width:25%" />
        <col style="width:30%" />
      </colgroup>
      <thead>
        <tr>
          <th class="c">Sl. No.</th>
          <th class="c">Institution</th>
          <th class="c">Date of Incident</th>
          <th>Student Details</th>
          <th>Incident Description</th>
          <th>Action Taken / Follow-up</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div class="sig-wrap">
      <div class="sig">
        <div class="sig-label">Submitted by:</div>
        <div class="sig-name">${esc(submittedBy)}</div>
        ${submittedBy !== "Dy. Chief Warden – SVES" ? `<div class="sig-role">Dy. Chief Warden – SVES</div>` : ""}
      </div>
    </div>
    <div class="foot">Sri Vishnu Educational Society | Hostel Incident Report | Date: ${esc(downloadDot)}</div>
  </div>
</body>
</html>`;
}

export async function downloadHostelIncidentReportPdf(opts: {
  incidents: HostelIncidentReport[];
  filterDate?: string;
  fromDate?: string;
  toDate?: string;
}): Promise<void> {
  const downloadDateIso = istDateKey();
  const html = buildHostelIncidentReportHTML({ ...opts, downloadDateIso });
  const rangeSlug = opts.fromDate && opts.toDate
    ? (opts.fromDate === opts.toDate ? opts.fromDate : `${opts.fromDate}-to-${opts.toDate}`)
    : opts.fromDate
      ? `from-${opts.fromDate}`
      : opts.toDate
        ? `upto-${opts.toDate}`
        : downloadDateIso;
  await renderHtmlToPdf(html, `hostel-incidents-${rangeSlug}.pdf`, {
    landscape: true,
    pageNumbers: false,
  });
}
