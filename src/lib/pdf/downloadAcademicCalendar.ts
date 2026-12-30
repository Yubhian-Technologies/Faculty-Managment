import { fetchCollegeLogoUrl } from "@/lib/pdf/logo";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { getAcademicCalendarHTML } from "@/lib/pdf/academicCalendarTemplate";
import { downloadTableXlsx } from "@/lib/attendance/tableExport";
import { ROMAN, displayDescription, semesterHeading, programmeShort, durationLabel, type AcademicCalendar } from "@/lib/college/academicCalendar";

type Printable = Pick<AcademicCalendar, "programme" | "academicYear" | "year" | "batch" | "refNo" | "issuedOn" | "semesters">;

async function collegeHeader() {
  const [info, logoUrl] = await Promise.all([
    fetch("/api/college/info").then((r) => (r.ok ? r.json() : {})).catch(() => ({})) as Promise<{ name?: string; affiliation?: string; address?: string }>,
    fetchCollegeLogoUrl(),
  ]);
  return { name: info.name || "College", affiliation: info.affiliation, address: info.address, logoUrl };
}
const fileName = (c: Printable, department?: string, revised?: boolean) =>
  `${revised ? "Revised-" : ""}Academic-Calendar-${ROMAN[c.year] ?? c.year}-${c.programme}-${c.academicYear}${department ? `-${department}` : ""}`.replace(/[^a-zA-Z0-9-_.]+/g, "-");

/** The calendar as an A4 PDF with the college's header (logo, name, affiliation, address). Prints what it is given. */
export async function downloadAcademicCalendarPdf(calendar: Printable, department?: string, revised?: boolean): Promise<void> {
  const html = getAcademicCalendarHTML({ college: await collegeHeader(), calendar, department, revised });
  await renderHtmlToPdf(html, `${fileName(calendar, department, revised)}.pdf`);
}

/** The same calendar as an Excel sheet: Semester | Description | From | To | Duration (Weeks), both semesters in one table. */
export async function downloadAcademicCalendarXlsx(calendar: Printable, department?: string, revised?: boolean): Promise<void> {
  const college = await collegeHeader();
  const rows = [...calendar.semesters].sort((a, b) => a.semester - b.semester)
    .flatMap((s) => s.rows.map((r) => [semesterHeading(calendar, s.semester), displayDescription(r.description), r.from, r.to, durationLabel(r)]));
  await downloadTableXlsx({
    title: `${revised ? "Revised " : ""}Academic Calendar for ${ROMAN[calendar.year] ?? calendar.year} ${programmeShort(calendar.programme)}${department ? ` - ${department}` : ""}`,
    subtitle: `Academic Year ${calendar.academicYear}${calendar.refNo ? ` | Ref.No. ${calendar.refNo}` : ""}`,
    headers: ["Semester", "Description", "From", "To", "Duration (Weeks)"], rows,
    college: { name: college.name, logoUrl: college.logoUrl },
  }, `${fileName(calendar, department, revised)}.xlsx`);
}
