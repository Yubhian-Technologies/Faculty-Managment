import { fetchCollegeLogoUrl } from "@/lib/pdf/logo";
import { renderMultiHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { getFacultyFeedbackHTML } from "@/lib/pdf/facultyFeedbackTemplate";
import type { FeedbackTargetSummary } from "@/types/subjectFeedback";

// Builds the feedback sheets in the browser, one page per subject + section; only the letterhead is fetched.
export async function downloadFacultyFeedbackPdf(summaries: FeedbackTargetSummary[], date: string, fileName: string): Promise<void> {
  const [info, logoUrl] = await Promise.all([
    fetch("/api/college/info").then((r) => (r.ok ? r.json() : {})).catch(() => ({})) as Promise<{ name?: string; address?: string; affiliation?: string }>,
    fetchCollegeLogoUrl(),
  ]);
  const college = { name: info.name || "College", address: info.address, affiliation: info.affiliation, logoUrl };
  await renderMultiHtmlToPdf(summaries.map((summary) => getFacultyFeedbackHTML({ summary, date, college })), `${fileName.replace(/[^a-zA-Z0-9-_]+/g, "-")}.pdf`);
}
