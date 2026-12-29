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
import type { SponsoredProjectRequest } from "@/types";

type SponsoredProjectRow = SponsoredProjectRequest & Record<string, unknown>;

export default function RAndDSponsoredProjectsPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<SponsoredProjectRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<SponsoredProjectRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [tab, setTab] = useState<"official" | "pending">("pending");
  const [approving, setApproving] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<SponsoredProjectRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);

  async function load() {
    setIsLoading(true);
    try {
      const res = await fetch("/api/college/sponsored-projects?scope=all");
      const data = await res.json() as { projects: SponsoredProjectRow[] };
      setProjects(data.projects ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load sponsored projects" });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  // Department, then Faculty Name, then the module's own filters narrow both tabs.
  const { filtered: shown, bar: filterBar } = useResearchFilters(projects);
  const pending = useMemo(() => shown.filter((p) => p.status === "PENDING"), [shown]);
  const official = useMemo(() => shown.filter((p) => p.status !== "PENDING"), [shown]);

  async function handleDelete(project: SponsoredProjectRow) {
    setDeleting(true);
    try {
      const res = await fetch(`/api/college/sponsored-projects/${project.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Sponsored project deleted" });
      setDeleteTarget(null);
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to delete sponsored project" });
    } finally {
      setDeleting(false);
    }
  }

  async function handleApprove(project: SponsoredProjectRow) {
    setApproving(project.id);
    try {
      const res = await fetch(`/api/college/sponsored-projects/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "APPROVED", expectedUpdatedAt: recordVersion((project as { updatedAt?: unknown }).updatedAt) }),
      });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Sponsored project approved" });
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to approve sponsored project" });
    } finally {
      setApproving(null);
    }
  }

  async function handleReject() {
    if (!rejectTarget) return;
    setRejecting(true);
    try {
      const res = await fetch(`/api/college/sponsored-projects/${rejectTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "REJECTED", rejectionReason: rejectReason.trim(), expectedUpdatedAt: recordVersion((rejectTarget as { updatedAt?: unknown }).updatedAt) }),
      });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Sponsored project rejected" });
      setRejectTarget(null);
      setRejectReason("");
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to reject sponsored project" });
    } finally {
      setRejecting(false);
    }
  }

  function ownerBadge(row: SponsoredProjectRow) {
    return row.ownerDesignation ?? ROLE_LABELS[row.ownerRole] ?? row.ownerRole;
  }

  const ownerColumn: Column<SponsoredProjectRow> = {
    key: "ownerName",
    header: "Owner",
    render: (row) => (
      <div>
        <p className="font-medium">{row.ownerName}</p>
        <Badge variant="outline" className="text-xs font-normal">{ownerBadge(row)}</Badge>
      </div>
    ),
  };

  const sharedColumns: Column<SponsoredProjectRow>[] = [
    { key: "title", className: WRAP_CLASS, header: "Title" },
    { key: "agencyName", className: WRAP_CLASS, header: "Agency", hideOnMobile: true },
    { key: "applicationNumber", className: WRAP_CLASS, header: "Application No.", hideOnMobile: true },
    {
      key: "projectStatus", header: "Status", hideOnMobile: true,
      render: (row) => (
        <span className="text-sm text-muted-foreground">
          {row.projectStatus === "APPLIED" ? "Applied" : `Sanctioned - ${row.sanctionedStatus === "COMPLETED" ? "Completed" : "Ongoing"}`}
        </span>
      ),
    },
  ];

  const officialColumns: Column<SponsoredProjectRow>[] = [
    ownerColumn,
    ...sharedColumns,
    {
      key: "actions", className: ACTIONS_CLASS,
      header: "",
      render: (row) => (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost" size="sm"
            onClick={(e) => { e.stopPropagation(); router.push(researchRecordHref("sponsored-projects", row.id)); }}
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

  const pendingColumns: Column<SponsoredProjectRow>[] = [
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
            onClick={(e) => { e.stopPropagation(); router.push(researchRecordHref("sponsored-projects", row.id)); }}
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
        title="Sponsored Research Projects"
        description="Verify sponsored research project records submitted by staff."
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
          onRowClick={(r) => router.push(researchRecordHref("sponsored-projects", r.id))}
          searchPlaceholder="Search sponsored projects..."
          searchKeys={["title", "ownerName", "agencyName"] as (keyof SponsoredProjectRow)[]}
          emptyTitle="No sponsored projects yet"
          emptyDescription="Approved sponsored project records show up here"
          csvFilename="sponsored-research-projects"
        />
      ) : (
        <DataTable
          data={pending}
          columns={pendingColumns}
          isLoading={isLoading}
          keyExtractor={(r) => r.id}
          onRowClick={(r) => router.push(researchRecordHref("sponsored-projects", r.id))}
          searchPlaceholder="Search pending submissions..."
          searchKeys={["title", "ownerName", "agencyName"] as (keyof SponsoredProjectRow)[]}
          emptyTitle="Nothing pending"
          emptyDescription="Self-submitted sponsored projects awaiting verification will show up here"
        />
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Sponsored Project?"
        description={`This will permanently remove "${deleteTarget?.title}" from ${deleteTarget?.ownerName}'s record.`}
        confirmLabel="Delete"
        variant="destructive"
        loading={deleting}
        onConfirm={() => { if (deleteTarget) void handleDelete(deleteTarget); }}
      />

      <ConfirmDialog
        open={!!rejectTarget}
        onOpenChange={(open) => { if (!open) { setRejectTarget(null); setRejectReason(""); } }}
        title="Reject Sponsored Project?"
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
