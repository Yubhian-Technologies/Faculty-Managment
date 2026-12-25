"use client";

import { FileCheck } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card } from "@/components/ui/card";

// College Office > Staff > Faculty Certificate Requests: certificate requests from faculty and supporting staff.
// The certificates they can ask for are not set up yet, so the page only says so for now.
export default function StaffCertificatesPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Faculty Certificate Requests" description="Certificate requests from faculty and supporting staff." />
      <Card className="flex flex-col items-center gap-2 p-10 text-center">
        <FileCheck className="size-8 text-muted-foreground" />
        <p className="text-sm font-medium">No certificate requests yet</p>
        <p className="max-w-md text-sm text-muted-foreground">
          The certificates that faculty and staff can request have not been set up. Requests will appear here once they are.
        </p>
      </Card>
    </div>
  );
}
