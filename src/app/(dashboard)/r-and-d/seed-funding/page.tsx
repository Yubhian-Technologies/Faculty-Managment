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
import type { SeedFundingProjectRequest } from "@/types";

type SeedFundingRow = SeedFundingProjectRequest & Record<string, unknown>;

export default function RAndDSeedFundingPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<SeedFundingRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<SeedFundingRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [tab, setTab] = useState<"official" | "pending">("pending");
  const [approving, setApproving] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<SeedFundingRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);

  async function load() {
    setIsLoading(true);
    try {
      const res = await fetch("/api/college/seed-funding?scope=all");
      const data = await res.json() as { projects: SeedFundingRow[] };
      setProjects(data.projects ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load seed funding projects" });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  // Department, then Faculty Name, then the module's own filters narrow both tabs.
  const { filtered: shown, bar: filterBar } = useResearchFilters(projects);
  const pending = useMemo(() => shown.filter((p) => p.status === "PENDING"), [shown]);
  const official = useMemo(() => shown.filter((p) => p.status !== "PENDING"), [shown]);

  async function handleDelete(project: SeedFundingRow) {
    setDeleting(true);
    try {
      const res = await fetch(`/api/college/seed-funding/${project.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Seed funding project deleted" });
      setDeleteTarget(null);
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to delete seed funding project" });
    } finally {
      setDeleting(false);
    }
  }

  async function handleApprove(project: SeedFundingRow) {
    setApproving(project.id);
    try {
      const res = await fetch(`/api/college/seed-funding/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "APPROVED", expectedUpdatedAt: recordVersion((project as { updatedAt?: unknown }).updatedAt) }),
      });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Seed funding project approved" });
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to approve seed funding project" });
    } finally {
      setApproving(null);
    }
  }

  async function handleReject() {
    if (!rejectTarget) return;
    setRejecting(true);
    try {
      const res = await fetch(`/api/college/seed-funding/${rejectTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "REJECTED", rejectionReason: rejectReason.trim(), expectedUpdatedAt: recordVersion((rejectTarget as { updatedAt?: unknown }).updatedAt) }),
      });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Seed funding project rejected" });
      setRejectTarget(null);
      setRejectReason("");
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to reject seed funding project" });
    } finally {
      setRejecting(false);
    }
  }

  function ownerBadge(row: SeedFundingRow) {
    return row.ownerDesignation ?? ROLE_LABELS[row.ownerRole] ?? row.ownerRole;
  }

  const ownerColumn: Column<SeedFundingRow> = {
    key: "ownerName",
    header: "Owner",
    render: (row) => (
      <div>
        <p className="font-medium">{row.ownerName}</p>
        <Badge variant="outline" className="text-xs font-normal">{ownerBadge(row)}</Badge>
      </div>
    ),
  };

  const sharedColumns: Column<SeedFundingRow>[] = [
    { key: "title", className: WRAP_CLASS, header: "Title" },
    { key: "piName", className: WRAP_CLASS, header: "PI", hideOnMobile: true },
    {
      key: "projectStatus", header: "Status", hideOnMobile: true,
      render: (row) => <span className="text-sm text-muted-foreground">{row.projectStatus === "SANCTIONED" ? "Sanctioned" : "Completed"}</span>,
    },
    {
      key: "totalAmountSanctioned", header: "Amount Sanctioned (₹)", hideOnMobile: true,
      render: (row) => <span className="text-sm text-muted-foreground">{row.totalAmountSanctioned ?? "-"}</span>,
    },
  ];

  const officialColumns: Column<SeedFundingRow>[] = [
    ownerColumn,
    ...sharedColumns,
    {
      key: "actions", className: ACTIONS_CLASS,
      header: "",
      render: (row) => (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost" size="sm"
            onClick={(e) => { e.stopPropagation(); router.push(researchRecordHref("seed-funding", row.id)); }}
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

  const pendingColumns: Column<SeedFundingRow>[] = [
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
            onClick={(e) => { e.stopPropagation(); router.push(researchRecordHref("seed-funding", row.id)); }}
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
        title="Seed Funding & Outcomes"
        description="Verify seed funding project records submitted by staff."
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
          onRowClick={(r) => router.push(researchRecordHref("seed-funding", r.id))}
          searchPlaceholder="Search seed funding projects..."
          searchKeys={["title", "ownerName", "piName"] as (keyof SeedFundingRow)[]}
          emptyTitle="No seed funding projects yet"
          emptyDescription="Approved seed funding project records show up here"
          csvFilename="seed-funding-projects"
        />
      ) : (
        <DataTable
          data={pending}
          columns={pendingColumns}
          isLoading={isLoading}
          keyExtractor={(r) => r.id}
          onRowClick={(r) => router.push(researchRecordHref("seed-funding", r.id))}
          searchPlaceholder="Search pending submissions..."
          searchKeys={["title", "ownerName", "piName"] as (keyof SeedFundingRow)[]}
          emptyTitle="Nothing pending"
          emptyDescription="Self-submitted seed funding projects awaiting verification will show up here"
        />
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Seed Funding Project?"
        description={`This will permanently remove "${deleteTarget?.title}" from ${deleteTarget?.ownerName}'s record.`}
        confirmLabel="Delete"
        variant="destructive"
        loading={deleting}
        onConfirm={() => { if (deleteTarget) void handleDelete(deleteTarget); }}
      />

      <ConfirmDialog
        open={!!rejectTarget}
        onOpenChange={(open) => { if (!open) { setRejectTarget(null); setRejectReason(""); } }}
        title="Reject Seed Funding Project?"
        description={`${rejectTarget?.ownerName} will be notified and can correct and resubmit "${rejectTarget?.title}".`}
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
          aria-label={rejectReasonLabel(rejectTarget?.title, rejectTarget?.ownerName)}
          aria-required="true"
          rows={3}
        />
      </ConfirmDialog>
    </div>
  );
}
