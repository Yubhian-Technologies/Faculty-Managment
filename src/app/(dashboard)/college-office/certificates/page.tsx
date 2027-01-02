"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { Inbox } from "@/components/certifications/Inbox";
import { IssuanceQueue } from "@/components/certifications/IssuanceQueue";

export default function CollegeOfficeCertificatesPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Certificate Issuance" description="Fee verification and final issue of certificates." />
      <div>
        <h2 className="mb-3 text-lg font-semibold tracking-tight">Fee Verification</h2>
        <Inbox />
      </div>
      <div>
        <h2 className="mb-3 text-lg font-semibold tracking-tight">Ready to Issue</h2>
        <IssuanceQueue />
      </div>
    </div>
  );
}
