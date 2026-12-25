import { PageHeader } from "@/components/shared/PageHeader";
import { DocumentInbox } from "@/components/documents/DocumentInbox";

export default function DocumentsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Circulars and Notices" description="Circulars, notices and letters sent to you." />
      <DocumentInbox />
    </div>
  );
}
