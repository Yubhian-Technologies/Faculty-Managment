"use client";
import { use } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DocumentViewer } from "@/components/documents/DocumentViewer";

export default function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <div className="space-y-6">
      <PageHeader title="Document" backHref="/documents" />
      <DocumentViewer id={id} />
    </div>
  );
}
