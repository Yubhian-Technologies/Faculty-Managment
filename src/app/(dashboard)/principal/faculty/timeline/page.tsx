"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { FacultyTimelineView } from "@/components/faculty/FacultyTimelineView";
import { resolveListBack, withListBack } from "@/lib/listReturn";

function PrincipalFacultyTimelineContent() {
  const listHref = resolveListBack(useSearchParams(), "/principal/faculty");
  return (
    <FacultyTimelineView
      fetchUrl="/api/college/faculty"
      backHref={listHref}
      rowHref={(row) =>
        withListBack(
          `/principal/faculty/${encodeURIComponent(row.department || "all")}/${row.id}`,
          listHref,
          "/principal/faculty"
        )
      }
    />
  );
}

export default function PrincipalFacultyTimelinePage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <PrincipalFacultyTimelineContent />
    </Suspense>
  );
}
