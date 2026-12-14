import { Badge } from "@/components/ui/badge";
import { BUG_REPORT_STATUS_LABELS, type BugReportStatus } from "@/lib/bugReports/types";

const TREATMENT: Record<BugReportStatus, string> = {
  PENDING: "border-amber-200 bg-amber-50 text-amber-800",
  IN_PROGRESS: "border-blue-200 bg-blue-50 text-blue-800",
  RESOLVED: "border-emerald-200 bg-emerald-50 text-emerald-800",
};

export function ReportStatusBadge({ status }: { status: BugReportStatus }) {
  return <Badge variant="outline" className={`rounded-md text-xs ${TREATMENT[status]}`}>{BUG_REPORT_STATUS_LABELS[status]}</Badge>;
}
