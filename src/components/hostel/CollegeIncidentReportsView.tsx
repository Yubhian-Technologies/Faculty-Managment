"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/theatre/client";
import type { HostelIncidentReport } from "@/types/hostel";
import { IncidentReportList } from "./IncidentReportList";

export function CollegeIncidentReportsView({
  blocks,
  studentHref,
}: {
  blocks?: { id: string; name: string }[];
  studentHref?: (r: HostelIncidentReport, studentId?: string) => string;
}) {
  const q = useQuery({
    queryKey: ["college", "hostel-incidents"],
    refetchOnMount: "always",
    queryFn: () => api<{ incidents: HostelIncidentReport[] }>("/api/college/hostel-incidents"),
  });

  return (
    <IncidentReportList
      incidents={q.data?.incidents ?? []}
      isLoading={q.isLoading}
      isError={q.isError}
      errorMessage={q.error instanceof Error ? q.error.message : undefined}
      onRetry={() => { void q.refetch(); }}
      blocks={blocks}
      studentHref={studentHref}
    />
  );
}
