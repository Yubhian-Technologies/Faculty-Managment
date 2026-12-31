"use client";

import { useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { OfficePipelineBoard } from "./OfficePipelineBoard";

export default function CollegeOfficePipelinePage() {
  const [scope, setScope] = useState<"active" | "closed">("active");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Hiring Pipeline"
        description={
          scope === "active"
            ? "Every hiring request across all departments, from request to faculty account creation."
            : "Completed and rejected hiring requests."
        }
      />

      <SegmentedTabs
        value={scope}
        onChange={(v) => setScope(v as "active" | "closed")}
        options={[{ key: "active", label: "Active" }, { key: "closed", label: "Past Hirings" }]}
      />

      <OfficePipelineBoard scope={scope} />
    </div>
  );
}
