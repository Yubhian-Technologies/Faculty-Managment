"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { HostelConsole } from "@/components/hostel/HostelConsole";

export default function WardenPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="My Blocks" description="Rooms and students of the blocks given to you." />
      <HostelConsole mode="warden" />
    </div>
  );
}
