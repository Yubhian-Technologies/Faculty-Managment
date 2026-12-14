"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { HostelConsole } from "@/components/hostel/HostelConsole";

export default function DeputyChiefWardenPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Hostel" description="Appoint wardens, give them blocks, and choose hostel representatives." />
      <HostelConsole mode="dcw" />
    </div>
  );
}
