"use client";

import { Suspense } from "react";
import { HostelConsole, type HostelMode, type HostelTab } from "./HostelConsole";

export function HostelSectionPage({
  title,
  description,
  mode,
  section,
  sections,
}: {
  title: string;
  description?: string;
  mode: HostelMode;
  section?: HostelTab;
  sections?: HostelTab[];
}) {
  return (
    <Suspense>
      <HostelConsole
        title={title}
        description={description}
        mode={mode}
        section={section}
        sections={sections}
      />
    </Suspense>
  );
}
