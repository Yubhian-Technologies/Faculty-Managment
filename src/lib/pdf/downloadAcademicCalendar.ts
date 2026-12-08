import { fetchCollegeLogoUrl } from "@/lib/pdf/logo";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { getAcademicCalendarHTML } from "@/lib/pdf/academicCalendarTemplate";
import { ROMAN, type AcademicCalendar } from "@/lib/college/academicCalendar";

/** The calendar as an A4 PDF with the college's header (logo, name, affiliation, address). Prints what is on screen. */
export async function downloadAcademicCalendarPdf(calendar: Pick<AcademicCalendar, "programme" | "academicYear" | "year" | "batch" | "refNo" | "issuedOn" | "semesters">, department?: string): Promise<void> {
  const [info, logoUrl] = await Promise.all([
    fetch("/api/college/info").then((r) => (r.ok ? r.json() : {})).catch(() => ({})) as Promise<{ name?: string; affiliation?: string; address?: string }>,
    fetchCollegeLogoUrl(),
  ]);
  const html = getAcademicCalendarHTML({ college: { name: info.name || "College", affiliation: info.affiliation, address: info.address, logoUrl }, calendar, department });
  const name = `Academic-Calendar-${ROMAN[calendar.year] ?? calendar.year}-${calendar.programme}-${calendar.academicYear}${department ? `-${department}` : ""}`;
  await renderHtmlToPdf(html, `${name.replace(/[^a-zA-Z0-9-_.]+/g, "-")}.pdf`);
}
