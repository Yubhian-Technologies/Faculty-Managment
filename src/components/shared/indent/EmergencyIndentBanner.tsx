import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { formatDate } from "@/lib/utils";
import type { IndentRequest } from "@/types";

export function isEmergencyIndentRequest(
  request?: Partial<Pick<IndentRequest, "isEmergency" | "status" | "managementApprovedAt" | "history">> | null
): boolean {
  if (!request) return false;
  if (request.isEmergency) return true;
  if (
    request.status === "PENDING_MANAGEMENT_APPROVAL" ||
    request.status === "MANAGEMENT_REJECTED" ||
    !!request.managementApprovedAt
  ) {
    return true;
  }
  return (request.history ?? []).some(
    (h) => h.action === "PENDING_MANAGEMENT_APPROVAL" || h.byRole === "MANAGEMENT"
  );
}

export function EmergencyIndentBadge({
  isEmergency,
  className,
}: {
  isEmergency?: boolean;
  className?: string;
}) {
  if (!isEmergency) return null;
  return (
    <Badge variant="destructive" className={className ? `text-xs gap-1 ${className}` : "text-xs gap-1"}>
      <AlertTriangle className="h-3 w-3" />
      Emergency Budget Indent
    </Badge>
  );
}

export function EmergencyIndentReasonCard({ request }: { request: IndentRequest }) {
  if (!isEmergencyIndentRequest(request)) return null;
  return (
    <Card className="border-red-300 bg-red-50/60">
      <CardContent className="p-4 flex items-start gap-3 text-sm text-red-950">
        <AlertTriangle className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">Emergency Budget Indent</span>
            {request.managementApprovedByName && (
              <span className="text-xs text-red-800">
                · Management Approved by {request.managementApprovedByName}
                {request.managementApprovedAt ? ` on ${formatDate(request.managementApprovedAt)}` : ""}
              </span>
            )}
          </div>
          {request.emergencyReason && (
            <p className="text-red-900">
              <span className="font-medium">Reason: </span>
              {request.emergencyReason}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
