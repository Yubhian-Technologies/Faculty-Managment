"use client";
import { PageHeader } from "@/components/shared/PageHeader";
import DocumentsAdmin from "@/components/documents/DocumentsAdmin";

// Circulars, Notices and Letters from an HOD: the same flow as the College Office, for the HOD's own department.
export default function HodCircularsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Circulars" description="Receive circulars, notices and letters published to you, and send your own to your department on the college letterhead. The sender chosen on each one approves it before it is published." />
      <DocumentsAdmin />
    </div>
  );
}
