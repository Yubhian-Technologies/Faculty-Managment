"use client";
import { PageHeader } from "@/components/shared/PageHeader";
import DocumentsAdmin from "@/components/documents/DocumentsAdmin";

// Circulars, Notices and Letters from the Exam Cell: the same flow as the College Office - compose, the sender approves, then publish.
export default function ExamCellOfficialDocumentsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Circulars" description="Receive circulars, notices and letters published to you, and send your own on the college letterhead. The sender chosen on each one approves it before it is published." />
      <DocumentsAdmin />
    </div>
  );
}
