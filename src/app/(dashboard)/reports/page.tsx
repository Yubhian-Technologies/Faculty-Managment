"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ReportsWorkspace } from "@/components/bugReports/ReportsWorkspace";

// Every role > Reports: raise a bug report and follow it. The Super Admin sees and resolves everyone's.
function ReportsPage() {
  const params = useSearchParams();
  const url = params.get("url") ?? "";
  return <ReportsWorkspace key={params.get("new") ? url : "list"} initialUrl={url} openForm={params.get("new") === "1"} openReportId={params.get("report") ?? undefined} />;
}

export default function Page() {
  return <Suspense fallback={null}><ReportsPage /></Suspense>;
}
