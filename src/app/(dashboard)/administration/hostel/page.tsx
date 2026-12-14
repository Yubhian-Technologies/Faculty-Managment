"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { HostelConsole } from "@/components/hostel/HostelConsole";

export default function AdministrationHostelPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Hostel" description="Build blocks, floors and rooms, and allot rooms to hostel students." />
      <HostelConsole mode="admin" />
    </div>
  );
}
