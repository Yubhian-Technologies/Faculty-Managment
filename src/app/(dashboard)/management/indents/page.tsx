"use client";

import { useEffect, useMemo, useState } from "react";
import { ClipboardList, Eye } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { LoadButton } from "@/components/shared/LoadButton";
import { CardSkeleton } from "@/components/shared/SkeletonLoader";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { IndentStatusBadge } from "@/components/shared/indent/IndentStatusBadge";
import { IndentDocumentsTabs } from "@/components/shared/indent/IndentDocumentsTabs";
import {
  EmergencyIndentBadge,
  EmergencyIndentReasonCard,
  isEmergencyIndentRequest,
} from "@/components/shared/indent/EmergencyIndentBanner";
import { toast } from "@/hooks/useToast";
import { cn, formatCurrency, formatDate, toDate } from "@/lib/utils";
import {
  indentItemsTotal,
  INDENT_STATUS_LABELS,
  type College,
  type Department,
  type IndentRequest,
  type IndentStatus,
} from "@/types";

type OverviewIndent = IndentRequest & {
  collegeName: string;
  locationId: string;
  locationName: string;
};

const EARLIEST_ACADEMIC_START_YEAR = 2008;

function academicYearLabel(startYear: number): string {
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

function currentAcademicStartYear(): number {
  const d = new Date();
  return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; // FY starts April
}

const ACADEMIC_YEARS = Array.from(
  { length: currentAcademicStartYear() - EARLIEST_ACADEMIC_START_YEAR + 1 },
  (_, i) => academicYearLabel(currentAcademicStartYear() - i)
);

function academicYearOf(value: Parameters<typeof toDate>[0]): string {
  const d = toDate(value);
  if (!d) return "";
  const startYear = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return academicYearLabel(startYear);
}

export default function ManagementIndentsPage() {
  const [requests, setRequests] = useState<OverviewIndent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [colleges, setColleges] = useState<College[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);

  const [academicYear, setAcademicYear] = useState<string>("ALL");
  const [collegeId, setCollegeId] = useState<string>("ALL");
  const [department, setDepartment] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  const [selectedIndent, setSelectedIndent] = useState<OverviewIndent | null>(null);

  useEffect(() => {
    fetch("/api/management/colleges")
      .then((r) => r.json() as Promise<{ colleges: College[] }>)
      .then((d) => setColleges(d.colleges ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load colleges" }));
  }, []);

  useEffect(() => {
    setDepartment("ALL");
    if (collegeId === "ALL") {
      setDepartments([]);
      return;
    }
    fetch(`/api/management/colleges/${collegeId}/departments`)
      .then((r) => r.json() as Promise<{ departments: Department[] }>)
      .then((d) => setDepartments(d.departments ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load departments" }));
  }, [collegeId]);

  useEffect(() => {
    setIsLoading(true);
    const params = new URLSearchParams();
    if (collegeId !== "ALL") params.set("collegeId", collegeId);
    fetch(`/api/purchase/indents/overview?${params.toString()}`)
      .then((r) => r.json() as Promise<{ indents: OverviewIndent[] }>)
      .then((d) => setRequests(d.indents ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load indent requests" }))
      .finally(() => setIsLoading(false));
  }, [collegeId, refreshKey]);

  const filtered = useMemo(() => {
    return requests.filter((r) => {
      if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
      if (department !== "ALL" && r.department !== department) return false;
      if (academicYear !== "ALL" && academicYearOf(r.createdAt) !== academicYear) return false;
      return true;
    });
  }, [requests, statusFilter, department, academicYear]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Budget History"
        description="Organisation-wide indent status across all colleges. Click any request to view Order Tracking, PO, GRN, and full details."
        actions={<LoadButton dirty={false} loading={isLoading} onClick={() => setRefreshKey((k) => k + 1)} />}
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <Select value={academicYear} onValueChange={setAcademicYear}>
          <SelectTrigger className="sm:max-w-[180px]">
            <SelectValue placeholder="Academic Year" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Years</SelectItem>
            {ACADEMIC_YEARS.map((y) => (
              <SelectItem key={y} value={y}>{y}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={collegeId} onValueChange={setCollegeId}>
          <SelectTrigger className="sm:max-w-[220px]">
            <SelectValue placeholder="College" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Colleges</SelectItem>
            {colleges.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={department} onValueChange={setDepartment} disabled={collegeId === "ALL"}>
          <SelectTrigger className="sm:max-w-[200px]">
            <SelectValue placeholder={collegeId === "ALL" ? "Select a college first" : "Department"} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Departments</SelectItem>
            {departments.map((d) => (
              <SelectItem key={d.id} value={d.name}>{d.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="sm:max-w-[200px]">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All statuses</SelectItem>
            {(Object.keys(INDENT_STATUS_LABELS) as IndentStatus[]).map((status) => (
              <SelectItem key={status} value={status}>{INDENT_STATUS_LABELS[status]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isLoading && (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => <CardSkeleton key={i} />)}
        </div>
      )}

      {!isLoading && filtered.length === 0 && (
        <EmptyState
          title="No indent requests"
          description="Indent requests raised by HODs across every college will appear here."
          icon={<ClipboardList className="h-8 w-8" />}
        />
      )}

      {!isLoading && filtered.length > 0 && (
        <div className="space-y-3">
          {filtered.map((r) => {
            const emergency = isEmergencyIndentRequest(r);
            const finalAmount =
              r.grnDetails?.grandTotal ??
              r.purchaseOrder?.netWorth ??
              indentItemsTotal(r.items);

            return (
              <Card
                key={r.id}
                onClick={() => setSelectedIndent(r)}
                className={cn(
                  "cursor-pointer transition-all hover:shadow-md hover:border-primary/40",
                  emergency && "border-red-300 bg-red-50/15"
                )}
              >
                <CardHeader className="py-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="text-base">{r.title}</CardTitle>
                        <EmergencyIndentBadge isEmergency={emergency} />
                        <Badge variant="outline" className="text-xs font-normal">
                          {r.requestType === "NON_GOODS" ? "Non-Goods" : "Goods"}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {r.collegeName} · {r.department} · {r.category} · Raised by {r.hodName} on{" "}
                        {formatDate(r.createdAt)} ·{" "}
                        <span className="font-semibold text-foreground">{formatCurrency(finalAmount)}</span>
                        {r.grnNumber ? ` · GRN #${r.grnNumber}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <IndentStatusBadge status={r.status} />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedIndent(r);
                        }}
                      >
                        <Eye className="h-3.5 w-3.5 mr-1" />
                        Details
                      </Button>
                    </div>
                  </div>
                </CardHeader>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={!!selectedIndent} onOpenChange={(open) => !open && setSelectedIndent(null)}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
          {selectedIndent && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2 pr-6">
                  <DialogTitle>{selectedIndent.title}</DialogTitle>
                  <EmergencyIndentBadge isEmergency={isEmergencyIndentRequest(selectedIndent)} />
                  <Badge variant="outline" className="text-xs font-normal">
                    {selectedIndent.requestType === "NON_GOODS" ? "Non-Goods" : "Goods"}
                  </Badge>
                  <IndentStatusBadge status={selectedIndent.status} />
                </div>
                <DialogDescription>
                  {selectedIndent.collegeName} · {selectedIndent.department} · {selectedIndent.category} · Raised by{" "}
                  {selectedIndent.hodName} on {formatDate(selectedIndent.createdAt)}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <EmergencyIndentReasonCard request={selectedIndent} />
                <IndentDocumentsTabs
                  request={selectedIndent}
                  viewerRole="MANAGEMENT"
                  canPrintGrn={
                    selectedIndent.status === "COMPLETED" || !!selectedIndent.grnAcceptedAt
                  }
                />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
