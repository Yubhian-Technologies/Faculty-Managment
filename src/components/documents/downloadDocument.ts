import { fetchCollegeLogoUrl } from "@/lib/pdf/logo";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { getOfficialDocumentPage } from "@/lib/pdf/officialDocumentTemplate";
import type { OfficialDocument } from "@/types/officialDocument";

export async function downloadDocumentPdf(doc: Parameters<typeof getOfficialDocumentPage>[0]["doc"] & Pick<OfficialDocument, "kind">): Promise<void> {
  const [info, logoUrl] = await Promise.all([
    fetch("/api/college/info").then((r) => (r.ok ? r.json() : {})).catch(() => ({})) as Promise<{ name?: string; affiliation?: string; address?: string }>,
    fetchCollegeLogoUrl(),
  ]);
  const html = getOfficialDocumentPage({ college: { name: info.name || "College", affiliation: info.affiliation, address: info.address, logoUrl }, doc });
  const base = (doc.refNo || doc.title || "document").replace(/[^a-zA-Z0-9-_.]+/g, "-");
  await renderHtmlToPdf(html, `${doc.kind}-${base}.pdf`);
}
