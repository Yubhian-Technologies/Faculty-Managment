"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, Trash2, Check, X } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { useResearchFilters } from "@/components/research/ResearchFilterBar";
import { WRAP_CLASS, ACTIONS_CLASS } from "@/components/research/tableLayout";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { researchRecordHref } from "@/lib/research/modules";
import { ChangedFieldsButton } from "@/components/research/PendingChangesPanel";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { rejectReasonLabel } from "@/lib/research/a11yNames";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { toast } from "@/hooks/useToast";
import { recordVersion } from "@/lib/research/recordVersion";
import { ROLE_LABELS } from "@/types";
import type { InnovationRequest, InnovationType } from "@/types";

type InnovationRow = InnovationRequest & Record<string, unknown>;

const INNOVATION_TYPE_LABELS: Record<InnovationType, string> = {
  IDEA: "Idea", PROTOTYPE: "Prototype", BUSINESS_MODEL: "Business Model", STARTUP: "Start-up",
  HACKATHON: "Hackathon", IDEATHON: "Ideathon",
};

export default function RAndDInnovationsPage() {
  const router = useRouter();
  const [records, setRecords] = useState<InnovationRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<InnovationRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [tab, setTab] = useState<"official" | "pending">("pending");
  const [approving, setApproving] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<InnovationRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);

  async function load() {
    setIsLoading(true);
    try {
      const res = await fetch("/api/college/innovations?scope=all");
      const data = await res.json() as { records: InnovationRow[] };
      setRecords(data.records ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load innovation records" });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  // Department, then Faculty Name, then the module's own filters narrow both tabs.
  const { filtered: shown, bar: filterBar } = useResearchFilters(records);
  const pending = useMemo(() => shown.filter((r) => r.status === "PENDING"), [shown]);
  const official = useMemo(() => shown.filter((r) => r.status !== "PENDING"), [shown]);

  async function handleDelete(record: InnovationRow) {
    setDeleting(true);
    try {
      const res = await fetch(`/api/college/innovations/${record.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Record deleted" });
      setDeleteTarget(null);
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to delete record" });
    } finally {
      setDeleting(false);
    }
  }

  async function handleApprove(record: InnovationRow) {
    setApproving(record.id);
    try {
      const res = await fetch(`/api/college/innovations/${record.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "APPROVED", expectedUpdatedAt: recordVersion((record as { updatedAt?: unknown }).updatedAt) }),
      });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Record approved" });
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to approve record" });
    } finally {
      setApproving(null);
    }
  }

  async function handleReject() {
    if (!rejectTarget) return;
    setRejecting(true);
    try {
      const res = await fetch(`/api/college/innovations/${rejectTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "REJECTED", rejectionReason: rejectReason.trim(), expectedUpdatedAt: recordVersion((rejectTarget as { updatedAt?: unknown }).updatedAt) }),
      });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Record rejected" });
      setRejectTarget(null);
      setRejectReason("");
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to reject record" });
    } finally {
      setRejecting(false);
    }
  }

  function ownerBadge(row: InnovationRow) {
    return row.ownerDesignation ?? ROLE_LABELS[row.ownerRole] ?? row.ownerRole;
  }

  const ownerColumn: Column<InnovationRow> = {
    key: "ownerName",
    header: "Owner",
    render: (row) => (
      <div>
        <p className="font-medium">{row.ownerName}</p>
        <Badge variant="outline" className="text-xs font-normal">{ownerBadge(row)}</Badge>
      </div>
    ),
  };

  const sharedColumns: Column<InnovationRow>[] = [
    { key: "innovationTitle", className: WRAP_CLASS, header: "Title" },
    { key: "academicYear", header: "A.Y.", hideOnMobile: true },
    { key: "innovationType", header: "Type", hideOnMobile: true, render: (row) => <span className="text-sm text-muted-foreground">{INNOVATION_TYPE_LABELS[row.innovationType]}</span> },
    { key: "innovatorType", header: "Innovator", hideOnMobile: true, render: (row) => <span className="text-sm text-muted-foreground">{row.innovatorType === "STUDENT" ? "Student" : "Faculty"}</span> },
  ];

  const officialColumns: Column<InnovationRow>[] = [
    ownerColumn,
    ...sharedColumns,
    {
      key: "actions", className: ACTIONS_CLASS,
      header: "",
      render: (row) => (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost" size="sm"
            onClick={(e) => { e.stopPropagation(); router.push(researchRecordHref("innovations", row.id)); }}
          >
            <Eye className="h-4 w-4 mr-1" />View
          </Button>
          <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={(e) => { e.stopPropagation(); setDeleteTarget(row); }}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ];

  const pendingColumns: Column<InnovationRow>[] = [
    { ...ownerColumn, header: "Submitted By" },
    ...sharedColumns,
    {
      key: "actions", className: ACTIONS_CLASS,
      header: "",
      render: (row) => (
        <div className="flex items-center gap-1">
          <ChangedFieldsButton record={row} />
          <Button
            variant="ghost" size="sm"
            onClick={(e) => { e.stopPropagation(); router.push(researchRecordHref("innovations", row.id)); }}
          >
            <Eye className="h-4 w-4 mr-1" />View
          </Button>
          <Button
            variant="ghost" size="sm" className="text-green-700 hover:text-green-700"
            loading={approving === row.id}
            onClick={(e) => { e.stopPropagation(); void handleApprove(row); }}
          >
            <Check className="h-4 w-4 mr-1" />Approve
          </Button>
          <Button
            variant="ghost" size="sm" className="text-destructive hover:text-destructive"
            onClick={(e) => { e.stopPropagation(); setRejectTarget(row); setRejectReason(""); }}
          >
            <X className="h-4 w-4 mr-1" />Reject
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Innovations"
        description="Verify innovation records submitted by staff."
      />

      <div className="flex gap-2 border-b">
        <button
          type="button"
          onClick={() => setTab("official")}
          className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${tab === "official" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
        >
          Official Records
        </button>
        <button
          type="button"
          onClick={() => setTab("pending")}
          className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px flex items-center gap-1.5 ${tab === "pending" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
        >
          Pending Verification
          {pending.length > 0 && <Badge variant="destructive" className="text-xs">{pending.length}</Badge>}
        </button>
      </div>

      {filterBar}

      {tab === "official" ? (
        <DataTable
          data={official}
          columns={officialColumns}
          isLoading={isLoading}
          keyExtractor={(r) => r.id}
          onRowClick={(r) => router.push(researchRecordHref("innovations", r.id))}
          searchPlaceholder="Search innovations..."
          searchKeys={["innovationTitle", "ownerName", "academicYear"] as (keyof InnovationRow)[]}
          emptyTitle="No records yet"
          emptyDescription="Approved innovation records show up here"
          csvFilename="innovations"
        />
      ) : (
        <DataTable
          data={pending}
          columns={pendingColumns}
          isLoading={isLoading}
          keyExtractor={(r) => r.id}
          onRowClick={(r) => router.push(researchRecordHref("innovations", r.id))}
          searchPlaceholder="Search pending submissions..."
          searchKeys={["innovationTitle", "ownerName", "academicYear"] as (keyof InnovationRow)[]}
          emptyTitle="Nothing pending"
          emptyDescription="Self-submitted innovation records awaiting verification will show up here"
        />
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Record?"
        description={`This will permanently remove "${deleteTarget?.innovationTitle}" from ${deleteTarget?.ownerName}'s record.`}
        confirmLabel="Delete"
        variant="destructive"
        loading={deleting}
        onConfirm={() => { if (deleteTarget) void handleDelete(deleteTarget); }}
      />

      <ConfirmDialog
        open={!!rejectTarget}
        onOpenChange={(open) => { if (!open) { setRejectTarget(null); setRejectReason(""); } }}
        title="Reject Record?"
        description={`${rejectTarget?.ownerName} will be notified and can correct and resubmit "${rejectTarget?.innovationTitle}".`}
        confirmLabel="Reject"
        variant="destructive"
        loading={rejecting}
        confirmDisabled={!rejectReason.trim()}
        onConfirm={() => void handleReject()}
      >
        <Textarea
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
          placeholder="Reason for rejection (required)..."
          aria-label={rejectReasonLabel(rejectTarget?.innovationTitle, rejectTarget?.ownerName)}
          aria-required="true"
          rows={3}
        />
      </ConfirmDialog>
    </div>
  );
}
