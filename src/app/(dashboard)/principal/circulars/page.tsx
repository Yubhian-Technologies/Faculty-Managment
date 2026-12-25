"use client";
import { PageHeader } from "@/components/shared/PageHeader";
import DocumentsAdmin from "@/components/documents/DocumentsAdmin";

// Circulars, Notices and Letters: the College Office composes, the Principal approves, then it is published.
export default function PrincipalCircularsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Circulars" description="Compose Circulars, Notices and Letters on the college letterhead. The sender chosen on each one approves it before it is published to its recipients." />
      <DocumentsAdmin />
    </div>
  );
}
