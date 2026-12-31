"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Eye, FlaskConical, Plus, Pencil, Trash2, Upload, Check, X } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { useResearchFilters, type ExtraFilter } from "@/components/research/ResearchFilterBar";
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
import type { ResearchPublication } from "@/types";

type PublicationRow = ResearchPublication & Record<string, unknown>;

// `createdAt` as sent over JSON - an admin Timestamp serializes to _seconds,
// and a record stored before it existed sorts last rather than first.
function submittedAt(row: PublicationRow): number {
  const ts = row.createdAt as { _seconds?: number; seconds?: number } | undefined;
  return (ts?._seconds ?? ts?.seconds ?? 0) * 1000;
}

// What the route actually refused with, so a refusal is readable rather than a
// bare "Failed to ..." with the reason thrown away.
async function serverError(res: Response): Promise<string> {
  try {
    const { error } = (await res.json()) as { error?: string };
    return error || `Request failed (${res.status})`;
  } catch {
    return `Request failed (${res.status})`;
  }
}

const EXTRA_FILTERS: ExtraFilter<PublicationRow>[] = [
  { id: "year", label: "Year", value: (r) => (r.publicationYear ? String(r.publicationYear) : "") },
  { id: "type", label: "Type", value: (r) => String(r.venueType ?? "") },
  { id: "indexing", label: "Indexing", value: (r) => String(r.indexing ?? "") },
];

export default function RAndDPublicationsPage() {
  const router = useRouter();
  // The queue (every record waiting for R&D) and the verified records, which arrive a page at a time.
  const [pendingRows, setPendingRows] = useState<PublicationRow[]>([]);
  const [verifiedRows, setVerifiedRows] = useState<PublicationRow[]>([]);
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<PublicationRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [tab, setTab] = useState<"verified" | "pending">("verified");
  const [approving, setApproving] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PublicationRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);

  async function load() {
    setIsLoading(true);
    try {
      const [pendingRes, verifiedRes] = await Promise.all([
        fetch("/api/college/publications?scope=all&view=pending"),
        fetch("/api/college/publications?scope=all&view=verified"),
      ]);
      if (!pendingRes.ok || !verifiedRes.ok) throw new Error();
      const pendingData = await pendingRes.json() as { publications: PublicationRow[] };
      const verifiedData = await verifiedRes.json() as { publications: PublicationRow[]; next?: string | null };
      setPendingRows(pendingData.publications ?? []);
      setVerifiedRows(verifiedData.publications ?? []);
      setNextPage(verifiedData.next ?? null);
    } catch {
      toast({ variant: "destructive", title: "Unable to load publications" });
    } finally {
      setIsLoading(false);
    }
  }

  // The next page of verified records (the cursor is the last document read).
  async function loadMore() {
    if (!nextPage) return;
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/college/publications?scope=all&view=verified&after=${encodeURIComponent(nextPage)}`);
      if (!res.ok) throw new Error();
      const data = await res.json() as { publications: PublicationRow[]; next?: string | null };
      const rows = data.publications ?? [];
      // A row already held is not added twice (the list may have been reloaded meanwhile).
      setVerifiedRows((prev) => {
        const held = new Set(prev.map((r) => r.id));
        return [...prev, ...rows.filter((r) => !held.has(r.id))];
      });
      setNextPage(data.next ?? null);
    } catch {
      toast({ variant: "destructive", title: "Unable to load more publications" });
    } finally {
      setLoadingMore(false);
    }
  }

  // Every verified record in ONE request (one read per record), for filtering, searching or exporting all of them.
  async function loadAll() {
    setLoadingMore(true);
    try {
      const res = await fetch("/api/college/publications?scope=all&view=all-verified");
      if (!res.ok) throw new Error();
      const data = await res.json() as { publications: PublicationRow[] };
      setVerifiedRows(data.publications ?? []);
      setNextPage(null);
    } catch {
      toast({ variant: "destructive", title: "Unable to load all publications" });
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => { void load(); }, []);

  // Newest submission first. The API orders publications by the YEAR OF
  // PUBLICATION, which is right for a record list but wrong for a review
  // queue: a paper from 2010 submitted a minute ago landed halfway down a long
  // list and looked as though it had never arrived.
  // Department, then Faculty Name, then the publication filters narrow both tabs.
  const publications = useMemo(() => [...pendingRows, ...verifiedRows], [pendingRows, verifiedRows]);
  const { filtered: shown, bar: filterBar } = useResearchFilters(publications, EXTRA_FILTERS);
  const pending = useMemo(
    () => shown
      .filter((p) => p.status === "PENDING")
      .sort((a, b) => submittedAt(b) - submittedAt(a)),
    [shown],
  );
  // A publication is either waiting for R&D or verified by them - every record
  // goes through verification now, whoever entered it (see
  // resolveSubmissionRoute). A record with no status predates that and was
  // R&D-entered, so it counts as verified.
  const verified = useMemo(
    () => shown
      .filter((p) => !p.status || p.status === "APPROVED")
      // Newest publication year first, across every page loaded so far.
      .sort((a, b) => (Number(b.publicationYear) || 0) - (Number(a.publicationYear) || 0)),
    [shown],
  );
  // A DOI / ISBN / ISSN repeated on the same profile, or the same paper on
  // another profile in the college - added by the API to every listed record,
  // old ones included. Shown, never acted on.
  const titleColumn: Column<PublicationRow> = {
    key: "title", className: WRAP_CLASS,
    header: "Title",
    render: (row) => {
      const warnings = row.repeatWarnings;
      return (
        <div className="space-y-1">
          <p>{row.title}</p>
          {warnings && (
            <div className="flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <div>{warnings.map((w) => <p key={w}>{w}</p>)}</div>
            </div>
          )}
        </div>
      );
    },
  };

  async function handleDelete(pub: PublicationRow) {
    setDeleting(true);
    try {
      const res = await fetch(`/api/college/publications/${pub.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Publication deleted" });
      setDeleteTarget(null);
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to delete publication" });
    } finally {
      setDeleting(false);
    }
  }

  async function handleApprove(pub: PublicationRow) {
    setApproving(pub.id);
    try {
      const res = await fetch(`/api/college/publications/${pub.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "APPROVED", expectedUpdatedAt: recordVersion((pub as { updatedAt?: unknown }).updatedAt) }),
      });
      if (!res.ok) throw new Error(await serverError(res));
      toast({ variant: "success", title: "Publication approved" });
      await load();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Unable to approve publication",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setApproving(null);
    }
  }

  async function handleReject() {
    if (!rejectTarget) return;
    setRejecting(true);
    try {
      const res = await fetch(`/api/college/publications/${rejectTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "REJECTED", rejectionReason: rejectReason.trim(), expectedUpdatedAt: recordVersion((rejectTarget as { updatedAt?: unknown }).updatedAt) }),
      });
      if (!res.ok) throw new Error(await serverError(res));
      toast({ variant: "success", title: "Publication rejected" });
      setRejectTarget(null);
      setRejectReason("");
      await load();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Unable to reject publication",
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setRejecting(false);
    }
  }

  function ownerBadge(row: PublicationRow) {
    return row.ownerDesignation ?? ROLE_LABELS[row.ownerRole] ?? row.ownerRole;
  }

  const verifiedColumns: Column<PublicationRow>[] = [
    {
      key: "ownerName",
      header: "Owner",
      render: (row) => (
        <div>
          <p className="font-medium">{row.ownerName}</p>
          <Badge variant="outline" className="text-xs font-normal">{ownerBadge(row)}</Badge>
        </div>
      ),
    },
    titleColumn,
    { key: "journalOrConference", className: WRAP_CLASS, header: "Journal / Conference", hideOnMobile: true },
    { key: "publicationYear", header: "Year" },
    {
      key: "indexing",
      header: "Indexing",
      hideOnMobile: true,
      render: (row) => <span className="text-sm text-muted-foreground">{row.indexing || "-"}</span>,
    },
    {
      key: "venueType",
      header: "Type",
      hideOnMobile: true,
      render: (row) => <span className="text-sm text-muted-foreground">{row.venueType || "-"}</span>,
    },
    {
      key: "actions", className: ACTIONS_CLASS,
      header: "",
      render: (row) => (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost" size="sm"
            onClick={(e) => { e.stopPropagation(); router.push(researchRecordHref("publications", row.id)); }}
          >
            <Eye className="h-4 w-4 mr-1" />View
          </Button>
          <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); router.push(`/r-and-d/publications/${row.id}/edit`); }}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={(e) => { e.stopPropagation(); setDeleteTarget(row); }}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ];

  const pendingColumns: Column<PublicationRow>[] = [
    {
      key: "ownerName",
      header: "Submitted By",
      render: (row) => (
        <div>
          <p className="font-medium">{row.ownerName}</p>
          <Badge variant="outline" className="text-xs font-normal">{ownerBadge(row)}</Badge>
        </div>
      ),
    },
    titleColumn,
    { key: "journalOrConference", className: WRAP_CLASS, header: "Journal / Conference", hideOnMobile: true },
    { key: "publicationYear", header: "Year" },
    {
      key: "actions", className: ACTIONS_CLASS,
      header: "",
      render: (row) => (
        <div className="flex items-center gap-1">
          <ChangedFieldsButton record={row} />
          <Button
            variant="ghost" size="sm"
            onClick={(e) => { e.stopPropagation(); router.push(researchRecordHref("publications", row.id)); }}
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
        title="Research Publications"
        description="Verify and manage the publication records of all staff."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => router.push("/r-and-d/publications/import")}>
              <Upload className="h-4 w-4 mr-2" />Import
            </Button>
            <Button onClick={() => router.push("/r-and-d/publications/new")}>
              <Plus className="h-4 w-4 mr-2" />Add Publication
            </Button>
          </div>
        }
      />

      <div className="flex gap-2 border-b">
        <button
          type="button"
          onClick={() => setTab("verified")}
          className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${tab === "verified" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
        >
          Verified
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
      {tab === "verified" && nextPage && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/20 p-3 text-sm text-muted-foreground">
          <span>{verifiedRows.length} verified publications loaded. Filters, search and export cover only these.</span>
          <Button variant="outline" size="sm" loading={loadingMore} onClick={() => void loadMore()}>Load More</Button>
          <Button variant="outline" size="sm" disabled={loadingMore} onClick={() => void loadAll()}>Load All</Button>
        </div>
      )}

      {tab === "verified" ? (
        <DataTable
          data={verified}
          columns={verifiedColumns}
          isLoading={isLoading}
          keyExtractor={(r) => r.id}
          onRowClick={(r) => router.push(researchRecordHref("publications", r.id))}
          searchPlaceholder="Search publications..."
          searchKeys={["title", "ownerName", "journalOrConference"] as (keyof PublicationRow)[]}
          emptyTitle="No verified publications yet"
          emptyDescription="Records appear here once they have been verified"
          emptyAction={
            <Button onClick={() => router.push("/r-and-d/publications/new")}>
              <FlaskConical className="h-4 w-4 mr-2" />Add Publication
            </Button>
          }
          csvFilename="research-publications"
        />
      ) : (
        <DataTable
          data={pending}
          columns={pendingColumns}
          isLoading={isLoading}
          keyExtractor={(r) => r.id}
          onRowClick={(r) => router.push(researchRecordHref("publications", r.id))}
          searchPlaceholder="Search pending submissions..."
          searchKeys={["title", "ownerName", "journalOrConference"] as (keyof PublicationRow)[]}
          emptyTitle="Nothing pending"
          emptyDescription="Self-submitted publications awaiting verification will show up here"
        />
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Publication?"
        description={`This will permanently remove "${deleteTarget?.title}" from ${deleteTarget?.ownerName}'s record.`}
        confirmLabel="Delete"
        variant="destructive"
        loading={deleting}
        onConfirm={() => { if (deleteTarget) void handleDelete(deleteTarget); }}
      />

      <ConfirmDialog
        open={!!rejectTarget}
        onOpenChange={(open) => { if (!open) { setRejectTarget(null); setRejectReason(""); } }}
        title="Reject Publication?"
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
