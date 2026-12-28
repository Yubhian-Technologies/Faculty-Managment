"use client";
import { useMemo } from "react";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { DOCUMENT_STYLE, getOfficialDocumentHTML } from "@/lib/pdf/officialDocumentTemplate";
import type { OfficialDocument } from "@/types/officialDocument";

type Previewable = Pick<OfficialDocument, "kind" | "kindLabel" | "source" | "title" | "refNo" | "date" | "blocks" | "letter" | "signatory" | "toLabels" | "copyToLabels"> & { to?: { layout?: "INLINE" | "STACKED"; joined?: string[] }; copyTo?: { layout?: "INLINE" | "STACKED"; joined?: string[] } };

/** The document exactly as it prints: the college's own letterhead from the system, the body from the editor. */
export function DocumentPreview({ doc }: { doc: Previewable }) {
  const { collegeInfo } = useCollegeInfo();
  const html = useMemo(
    () => getOfficialDocumentHTML({ college: { name: collegeInfo?.name ?? "", affiliation: collegeInfo?.affiliation, address: collegeInfo?.address, logoUrl: collegeInfo?.hasCustomLogo ? collegeInfo.logoUrl : undefined }, doc }),
    [collegeInfo, doc],
  );
  return (
    <div className="overflow-auto rounded-md border bg-muted/40 p-3">
      <style>{DOCUMENT_STYLE}</style>
      <div className="mx-auto w-fit shadow-sm" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
