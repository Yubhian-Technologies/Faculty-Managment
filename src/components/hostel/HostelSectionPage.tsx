"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { HostelConsole, type HostelMode, type HostelTab } from "./HostelConsole";

export function HostelSectionPage({
  title,
  description,
  mode,
  section,
  sections,
}: {
  title: string;
  description: string;
  mode: HostelMode;
  section?: HostelTab;
  sections?: HostelTab[];
}) {
  return (
    <div className="space-y-6">
      <PageHeader title={title} description={description} />
      <HostelConsole mode={mode} section={section} sections={sections} />
    </div>
  );
}
