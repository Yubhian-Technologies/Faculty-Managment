"use client";

import { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/theatre/client";
import { formatDate } from "@/lib/utils";
import type { BlockSummary } from "@/lib/hostel/server";
import type {
  HostelAsset, HostelAssetRequest, HostelAssetRequestStatus, HostelAssetRequestType,
} from "@/types/hostel";
import type { HostelMode } from "./HostelConsole";

const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request.", variant: "destructive" });

const COMMON_ASSETS = ["Mat", "Fan", "Cot", "Bed", "Chair", "Table", "Cupboard", "Light"];

const REQ_TYPE_LABEL: Record<HostelAssetRequestType, string> = {
  DAMAGED_REPLACEMENT: "Damaged Replacement",
  NEW_REQUIREMENT: "New Asset Needed",
  REPAIR: "Repair",
};

const REQ_STATUS_VARIANT: Record<HostelAssetRequestStatus, "default" | "secondary" | "destructive" | "outline"> = {
  PENDING: "secondary",
  APPROVED: "default",
  REJECTED: "destructive",
  FULFILLED: "outline",
};

function fmtDate(ms: number): string {
  return formatDate(new Date(ms));
}

export function AssetManagementTab({
  mode,
  blocks,
  addOpen: controlledAddOpen,
  onAddOpenChange,
  requestOpen: controlledReqOpen,
  onRequestOpenChange,
}: {
  mode: HostelMode;
  blocks: BlockSummary[];
  addOpen?: boolean;
  onAddOpenChange?: (open: boolean) => void;
  requestOpen?: boolean;
  onRequestOpenChange?: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const isWarden = mode === "warden";
  const canManage = mode === "warden" || mode === "dcw";
  const isApprover = mode === "admin";
  const blockAllLabel = isWarden ? "All Assigned Blocks" : "All Blocks";
  const [subTab, setSubTab] = useState<"inventory" | "requests">("inventory");
  const [blockFilter, setBlockFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [localAddOpen, setLocalAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<HostelAsset | null>(null);
  const [localReqOpen, setLocalReqOpen] = useState(false);
  const [rowReqAsset, setRowReqAsset] = useState<HostelAsset | undefined>(undefined);
  const [reviewTarget, setReviewTarget] = useState<{ req: HostelAssetRequest; action: "APPROVE" | "REJECT" } | null>(null);

  const addControlled = onAddOpenChange !== undefined;
  const reqControlled = onRequestOpenChange !== undefined;
  const addDialogOpen = Boolean(addControlled ? controlledAddOpen : localAddOpen);
  const reqDialogOpen = Boolean((reqControlled ? controlledReqOpen : localReqOpen) || rowReqAsset);

  const closeAdd = () => {
    setLocalAddOpen(false);
    onAddOpenChange?.(false);
  };
  const closeReq = () => {
    setRowReqAsset(undefined);
    setLocalReqOpen(false);
    onRequestOpenChange?.(false);
  };

  const blockParam = blockFilter !== "ALL" ? blockFilter : "";
  const q = useQuery({
    queryKey: ["hostel", "assets", blockParam],
    refetchOnMount: "always",
    queryFn: () => api<{ assets: HostelAsset[]; requests: HostelAssetRequest[] }>(
      `/api/hostel/assets${blockParam ? `?blockId=${blockParam}` : ""}`,
    ),
  });

  const blockMap = useMemo(() => new Map(blocks.map((b) => [b.id, b])), [blocks]);
  const assets = useMemo(() => q.data?.assets ?? [], [q.data]);
  const requests = useMemo(() => q.data?.requests ?? [], [q.data]);
  const filteredRequests = useMemo(
    () => (statusFilter === "ALL" ? requests : requests.filter((r) => r.status === statusFilter)),
    [requests, statusFilter],
  );
  const reload = () => { void qc.invalidateQueries({ queryKey: ["hostel", "assets"] }); };

  const totals = useMemo(() => {
    let total = 0;
    let damaged = 0;
    for (const a of assets) {
      total += a.totalCount;
      damaged += a.damagedCount;
    }
    const pending = requests.filter((r) => r.status === "PENDING").length;
    return { total, working: Math.max(0, total - damaged), damaged, pending };
  }, [assets, requests]);

  async function runRequestAction(req: HostelAssetRequest, action: "FULFILL" | "CANCEL") {
    try {
      await api(`/api/hostel/assets/requests/${req.id}`, "PATCH", { action });
      toast({
        title: action === "FULFILL"
          ? "Request marked as fulfilled and stock updated."
          : "Pending request cancelled and inventory restored.",
      });
      reload();
    } catch (e) {
      fail(e);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={subTab === "inventory" ? "default" : "outline"} onClick={() => setSubTab("inventory")}>
          Block Assets Inventory
        </Button>
        <Button size="sm" variant={subTab === "requests" ? "default" : "outline"} onClick={() => setSubTab("requests")}>
          Asset Requests{totals.pending > 0 ? ` (${totals.pending})` : ""}
        </Button>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="asset-filter-block" className="text-xs text-muted-foreground">Hostel Block</Label>
            <Select value={blockFilter} onValueChange={setBlockFilter}>
              <SelectTrigger id="asset-filter-block" className="w-full sm:w-52 bg-background">
                <SelectValue placeholder={blockAllLabel} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">{blockAllLabel}</SelectItem>
                {blocks.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {subTab === "requests" && (
            <div className="space-y-1.5">
              <Label htmlFor="asset-filter-status" className="text-xs text-muted-foreground">Request Status</Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger id="asset-filter-status" className="w-full sm:w-44 bg-background">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Statuses</SelectItem>
                  <SelectItem value="PENDING">Pending</SelectItem>
                  <SelectItem value="APPROVED">Approved</SelectItem>
                  <SelectItem value="REJECTED">Rejected</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {!canManage && <Badge variant="outline" className="h-9 px-3">Inventory View Only (Maintained by Wardens &amp; Dy. Chief Warden)</Badge>}
        </div>
        {canManage && (!addControlled || !reqControlled) && (
          <div className="flex flex-wrap gap-2">
            {!reqControlled && (
              <Button variant="outline" onClick={() => setLocalReqOpen(true)} disabled={!blocks.length}>
                Raise Asset Request
              </Button>
            )}
            {!addControlled && (
              <Button onClick={() => setLocalAddOpen(true)} disabled={!blocks.length}>
                Add Asset
              </Button>
            )}
          </div>
        )}
      </div>

      {q.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{q.error instanceof Error ? q.error.message : "Unable to load assets."}</span>
          <Button size="sm" variant="outline" onClick={reload}>Retry</Button>
        </div>
      )}

      <div className="flex flex-wrap gap-2 text-xs">
        <Badge variant="outline">Total Units: {totals.total}</Badge>
        <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">Working: {totals.working}</Badge>
        <Badge variant="destructive">Damaged: {totals.damaged}</Badge>
        <Badge variant="secondary">Pending Requests: {totals.pending}</Badge>
      </div>

      {!blocks.length && <p className="text-sm text-muted-foreground">No hostel blocks available.</p>}

      {!!blocks.length && subTab === "inventory" && (
        <div className="rounded-xl border bg-card p-4 space-y-3">
          <p className="font-semibold">Block Assets Inventory</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left bg-muted/40">
                  <th className="p-2">Asset</th>
                  <th className="p-2">Block</th>
                  <th className="p-2">Total</th>
                  <th className="p-2">Working</th>
                  <th className="p-2">Damaged</th>
                  {canManage && <th className="p-2 text-right">Action</th>}
                </tr>
              </thead>
              <tbody>
                {assets.map((a) => (
                  <tr key={a.id} className="border-b last:border-0">
                    <td className="p-2 font-medium">{a.name}</td>
                    <td className="p-2">{blockMap.get(a.blockId)?.name ?? a.blockId}</td>
                    <td className="p-2">{a.totalCount}</td>
                    <td className="p-2 text-emerald-700 font-medium">{Math.max(0, a.totalCount - a.damagedCount)}</td>
                    <td className="p-2">{a.damagedCount > 0 ? <Badge variant="destructive">{a.damagedCount}</Badge> : "0"}</td>
                    {canManage && (
                      <td className="p-2 text-right whitespace-nowrap space-x-1.5">
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setEditTarget(a)}>
                          Update
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setRowReqAsset(a)}>
                          Request
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
                {!assets.length && !q.isError && (
                  <tr>
                    <td className="p-4 text-muted-foreground" colSpan={canManage ? 6 : 5}>
                      {q.isLoading ? "Loading..." : "No assets added yet."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!!blocks.length && subTab === "requests" && (
        <div className="rounded-xl border bg-card p-4 space-y-3">
          <p className="font-semibold">Asset Replacement &amp; New Asset Requests</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left bg-muted/40">
                  <th className="p-2">Date</th>
                  <th className="p-2">Block</th>
                  <th className="p-2">Asset</th>
                  <th className="p-2">Type</th>
                  <th className="p-2">Qty</th>
                  <th className="p-2">Reason / Damage</th>
                  <th className="p-2">Raised By</th>
                  <th className="p-2">Status</th>
                  <th className="p-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredRequests.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="p-2 text-xs whitespace-nowrap">{fmtDate(r.requestedAtMs)}</td>
                    <td className="p-2">{blockMap.get(r.blockId)?.name ?? r.blockId}</td>
                    <td className="p-2 font-medium">{r.assetName}</td>
                    <td className="p-2 text-xs">{REQ_TYPE_LABEL[r.requestType]}</td>
                    <td className="p-2">{r.quantity}</td>
                    <td className="p-2 text-xs">
                      <p>{r.reason}</p>
                      {r.reviewNote && <p className="text-muted-foreground mt-0.5">Authority note: {r.reviewNote}</p>}
                    </td>
                    <td className="p-2 text-xs text-muted-foreground">{r.requestedByName}</td>
                    <td className="p-2">
                      <Badge
                        variant={REQ_STATUS_VARIANT[r.status]}
                        className={r.status === "FULFILLED" ? "border-emerald-600/40 text-emerald-700" : undefined}
                      >
                        {r.status}
                      </Badge>
                      {r.reviewedByName && (
                        <p className="text-[11px] text-muted-foreground mt-0.5">by {r.reviewedByName}</p>
                      )}
                      {r.status === "FULFILLED" && r.fulfilledByName && (
                        <p className="text-[11px] text-muted-foreground">fulfilled by {r.fulfilledByName}</p>
                      )}
                    </td>
                    <td className="p-2 text-right whitespace-nowrap space-x-1.5">
                      {isApprover && r.status === "PENDING" && (
                        <>
                          <Button size="sm" className="h-7 px-2.5 text-xs" onClick={() => setReviewTarget({ req: r, action: "APPROVE" })}>
                            Approve
                          </Button>
                          <Button size="sm" variant="destructive" className="h-7 px-2.5 text-xs" onClick={() => setReviewTarget({ req: r, action: "REJECT" })}>
                            Reject
                          </Button>
                        </>
                      )}
                      {r.status === "PENDING" && (isWarden || (mode === "dcw" && user?.uid === r.requestedByUid)) && (
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => runRequestAction(r, "CANCEL")}>
                          Cancel
                        </Button>
                      )}
                      {r.status === "APPROVED" && (
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => runRequestAction(r, "FULFILL")}>
                          Mark Fulfilled
                        </Button>
                      )}
                      {r.status !== "APPROVED" && !(isApprover && r.status === "PENDING") && !(r.status === "PENDING" && (isWarden || (mode === "dcw" && user?.uid === r.requestedByUid))) && (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
                {!filteredRequests.length && !q.isError && (
                  <tr>
                    <td className="p-4 text-muted-foreground" colSpan={9}>
                      {q.isLoading ? "Loading..." : requests.length === 0 ? "No asset requests raised yet." : "No requests match the selected filters."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {addDialogOpen && (
        <AddAssetsBatchDialog
          blocks={blocks}
          existingAssets={assets}
          defaultBlockId={blockParam || blocks[0]?.id || ""}
          onClose={closeAdd}
          onSaved={() => { closeAdd(); reload(); }}
        />
      )}

      {editTarget && (
        <UpdateAssetDialog
          asset={editTarget}
          onClose={() => setEditTarget(null)}
          onSaved={() => { setEditTarget(null); reload(); }}
        />
      )}

      {reqDialogOpen && (
        <AssetRequestDialog
          blocks={blocks}
          assets={assets}
          defaultBlockId={rowReqAsset?.blockId ?? (blockParam || blocks[0]?.id || "")}
          defaultAsset={rowReqAsset}
          onClose={closeReq}
          onSaved={() => { closeReq(); reload(); }}
        />
      )}

      {reviewTarget && (
        <ReviewRequestDialog
          target={reviewTarget}
          onClose={() => setReviewTarget(null)}
          onSaved={() => { setReviewTarget(null); reload(); }}
        />
      )}
    </div>
  );
}

type NewAssetRow = { key: string; name: string; totalCount: string };

function AddAssetsBatchDialog({
  blocks, existingAssets, defaultBlockId, onClose, onSaved,
}: {
  blocks: BlockSummary[];
  existingAssets: HostelAsset[];
  defaultBlockId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [blockId, setBlockId] = useState(defaultBlockId);
  const [rows, setRows] = useState<NewAssetRow[]>([{ key: "r1", name: "", totalCount: "10" }]);
  const [busy, setBusy] = useState(false);

  const existingNames = useMemo(
    () => new Set(existingAssets.filter((a) => a.blockId === blockId).map((a) => a.name.trim().toLowerCase())),
    [existingAssets, blockId],
  );
  const draftNames = useMemo(
    () => new Set(rows.map((r) => r.name.trim().toLowerCase()).filter(Boolean)),
    [rows],
  );

  function addChip(item: string) {
    const low = item.toLowerCase();
    if (existingNames.has(low) || draftNames.has(low)) return;
    setRows((prev) => {
      if (prev.length === 1 && !prev[0].name.trim()) {
        return [{ ...prev[0], name: item }];
      }
      if (prev.length >= 25) return prev;
      return [...prev, { key: `r${Date.now()}-${Math.random()}`, name: item, totalCount: "10" }];
    });
  }

  function addBlankRow() {
    setRows((prev) => (prev.length >= 25 ? prev : [...prev, { key: `r${Date.now()}-${Math.random()}`, name: "", totalCount: "10" }]));
  }

  async function submit() {
    for (let i = 0; i < rows.length; i++) {
      if (!rows[i].name.trim()) {
        toast({ title: `Item ${i + 1}: Enter the asset name.`, variant: "destructive" });
        return;
      }
      const qty = Number(rows[i].totalCount);
      if (!Number.isInteger(qty) || qty < 1) {
        toast({ title: `Item ${i + 1}: Enter a valid total quantity.`, variant: "destructive" });
        return;
      }
    }
    setBusy(true);
    try {
      await api("/api/hostel/assets", "POST", {
        blockId,
        items: rows.map((r) => ({
          name: r.name.trim(),
          totalCount: Number(r.totalCount),
          damagedCount: 0,
        })),
      });
      toast({ title: rows.length > 1 ? `${rows.length} assets added.` : "Asset added." });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Add Block Assets</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Hostel Block *</Label>
            <Select value={blockId} onValueChange={setBlockId}>
              <SelectTrigger className="bg-background"><SelectValue placeholder="Select block" /></SelectTrigger>
              <SelectContent>
                {blocks.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Quick-Add Common Items</Label>
            <div className="flex flex-wrap gap-1.5">
              {COMMON_ASSETS.map((item) => {
                const low = item.toLowerCase();
                const inBlock = existingNames.has(low);
                const inDraft = draftNames.has(low);
                return (
                  <button
                    key={item}
                    type="button"
                    disabled={inBlock || inDraft || rows.length >= 25}
                    onClick={() => addChip(item)}
                    title={inBlock ? "Already exists in this block" : inDraft ? "Already in list below" : `Add ${item}`}
                    className={`rounded-md border px-2.5 py-1 text-xs transition ${
                      inBlock
                        ? "bg-muted text-muted-foreground opacity-50 cursor-not-allowed"
                        : inDraft
                          ? "border-primary bg-primary/10 text-primary cursor-default"
                          : "hover:bg-accent"
                    }`}
                  >
                    + {item}{inBlock ? " (Added)" : inDraft ? " ✓" : ""}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs">Items to Add ({rows.length})</Label>
              <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={rows.length >= 25} onClick={addBlankRow}>
                <Plus className="h-3.5 w-3.5 mr-1" />
                Add Row
              </Button>
            </div>
            <div className="space-y-2">
              {rows.map((row, idx) => (
                <div key={row.key} className="grid grid-cols-[1fr_110px_auto] gap-2 items-end">
                  <div className="space-y-1">
                    {idx === 0 && <Label className="text-[11px] text-muted-foreground">Asset Name *</Label>}
                    <Input
                      value={row.name}
                      onChange={(e) => setRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, name: e.target.value } : r)))}
                      placeholder="e.g. Mat, Fan, Cot"
                    />
                  </div>
                  <div className="space-y-1">
                    {idx === 0 && <Label className="text-[11px] text-muted-foreground">Total Qty *</Label>}
                    <Input
                      type="number"
                      min={1}
                      value={row.totalCount}
                      onChange={(e) => setRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, totalCount: e.target.value } : r)))}
                    />
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-10 w-9 text-muted-foreground"
                    disabled={rows.length === 1}
                    onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                    aria-label="Remove row"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>
              {busy ? "Saving..." : rows.length > 1 ? `Save ${rows.length} Assets` : "Save Asset"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function UpdateAssetDialog({
  asset, onClose, onSaved,
}: {
  asset: HostelAsset;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [totalCount, setTotalCount] = useState(String(asset.totalCount));
  const [damagedCount, setDamagedCount] = useState(String(asset.damagedCount));
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await api(`/api/hostel/assets/${asset.id}`, "PATCH", {
        blockId: asset.blockId,
        roomId: asset.roomId ?? "",
        name: asset.name,
        totalCount: Number(totalCount),
        damagedCount: Number(damagedCount || 0),
        notes: asset.notes ?? "",
      });
      toast({ title: "Asset updated." });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md">
        <DialogHeader><DialogTitle>Update {asset.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Total Quantity *</Label>
              <Input type="number" min={1} value={totalCount} onChange={(e) => setTotalCount(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Damaged Count</Label>
              <Input type="number" min={0} value={damagedCount} onChange={(e) => setDamagedCount(e.target.value)} />
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Tip: Raising a Damaged Replacement or Repair request automatically updates the Damaged count and restores it on fulfillment.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "Saving..." : "Save"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type RequestRow = {
  key: string;
  requestType: HostelAssetRequestType;
  assetId: string;
  assetName: string;
  quantity: string;
  reason: string;
};

function makeReqRow(asset?: HostelAsset): RequestRow {
  const working = asset ? Math.max(0, asset.totalCount - asset.damagedCount) : 0;
  const requestType: HostelAssetRequestType = asset
    ? (working > 0 ? "DAMAGED_REPLACEMENT" : "NEW_REQUIREMENT")
    : "DAMAGED_REPLACEMENT";
  return {
    key: `req-${Date.now()}-${Math.random()}`,
    requestType,
    assetId: asset?.id ?? "",
    assetName: asset?.name ?? "",
    quantity: "1",
    reason: "",
  };
}

function AssetRequestDialog({
  blocks, assets, defaultBlockId, defaultAsset, onClose, onSaved,
}: {
  blocks: BlockSummary[];
  assets: HostelAsset[];
  defaultBlockId: string;
  defaultAsset?: HostelAsset;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [blockId, setBlockId] = useState(defaultBlockId);
  const [rows, setRows] = useState<RequestRow[]>(() => [makeReqRow(defaultAsset)]);
  const [busy, setBusy] = useState(false);

  const blockAssets = useMemo(() => assets.filter((a) => a.blockId === blockId), [assets, blockId]);
  const assetById = useMemo(() => new Map(blockAssets.map((a) => [a.id, a])), [blockAssets]);

  function remainingWorkingForRow(row: RequestRow): number | null {
    if (row.requestType === "NEW_REQUIREMENT") return null;
    const a = assetById.get(row.assetId);
    if (!a) return 0;
    const baseWorking = Math.max(0, a.totalCount - a.damagedCount);
    const claimedElsewhere = rows.reduce((sum, other) => {
      if (other.key === row.key || other.assetId !== row.assetId || other.requestType === "NEW_REQUIREMENT") return sum;
      return sum + Math.max(0, Number(other.quantity) || 0);
    }, 0);
    return Math.max(0, baseWorking - claimedElsewhere);
  }

  function updateRow(key: string, patch: Partial<RequestRow>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function addRow() {
    setRows((prev) => (prev.length >= 25 ? prev : [...prev, makeReqRow()]));
  }

  function addNewItemChip(itemName: string) {
    const existing = blockAssets.find((a) => a.name.toLowerCase() === itemName.toLowerCase());
    setRows((prev) => {
      const target = prev.length === 1 && prev[0].requestType === "NEW_REQUIREMENT" && !prev[0].assetId && !prev[0].assetName.trim()
        ? prev[0].key
        : null;
      if (target) {
        return prev.map((r) => (r.key === target ? { ...r, assetId: existing?.id ?? "", assetName: itemName } : r));
      }
      if (prev.length >= 25) return prev;
      return [
        ...prev,
        {
          key: `req-${Date.now()}-${Math.random()}`,
          requestType: "NEW_REQUIREMENT",
          assetId: existing?.id ?? "",
          assetName: itemName,
          quantity: "1",
          reason: "",
        },
      ];
    });
  }

  async function submit() {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.requestType !== "NEW_REQUIREMENT" && !r.assetId) {
        toast({ title: `Item ${i + 1}: Select an existing block asset for replacement or repair.`, variant: "destructive" });
        return;
      }
      if (r.requestType === "NEW_REQUIREMENT" && !r.assetId && !r.assetName.trim()) {
        toast({ title: `Item ${i + 1}: Enter the asset name.`, variant: "destructive" });
        return;
      }
      const qty = Number(r.quantity);
      if (!Number.isInteger(qty) || qty < 1) {
        toast({ title: `Item ${i + 1}: Enter a valid quantity.`, variant: "destructive" });
        return;
      }
      if (r.requestType !== "NEW_REQUIREMENT") {
        const avail = remainingWorkingForRow(r) ?? 0;
        if (qty > avail) {
          toast({ title: `Item ${i + 1}: Only ${avail} working unit(s) available for this asset.`, variant: "destructive" });
          return;
        }
      }
      if (!r.reason.trim()) {
        toast({ title: `Item ${i + 1}: Enter the damage details or reason.`, variant: "destructive" });
        return;
      }
    }

    setBusy(true);
    try {
      await api("/api/hostel/assets/requests", "POST", {
        blockId,
        items: rows.map((r) => ({
          assetId: r.assetId,
          assetName: r.assetName.trim(),
          requestType: r.requestType,
          quantity: Number(r.quantity),
          reason: r.reason.trim(),
        })),
      });
      toast({
        title: rows.length > 1
          ? `${rows.length} asset requests submitted to upper authority.`
          : "Asset request submitted to upper authority.",
      });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Raise Asset Request</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Hostel Block *</Label>
            <Select
              value={blockId}
              onValueChange={(v) => {
                setBlockId(v);
                setRows((prev) => prev.map((r) => ({ ...r, assetId: "", assetName: r.requestType === "NEW_REQUIREMENT" ? r.assetName : "" })));
              }}
            >
              <SelectTrigger className="bg-background"><SelectValue placeholder="Select block" /></SelectTrigger>
              <SelectContent>
                {blocks.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Quick-Add New Asset Request</Label>
            <div className="flex flex-wrap gap-1.5">
              {COMMON_ASSETS.map((item) => (
                <button
                  key={item}
                  type="button"
                  disabled={rows.length >= 25}
                  onClick={() => addNewItemChip(item)}
                  className="rounded-md border px-2.5 py-1 text-xs hover:bg-accent"
                >
                  + {item}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            {rows.map((row, idx) => {
              const needsExisting = row.requestType !== "NEW_REQUIREMENT";
              const avail = remainingWorkingForRow(row);
              const qtyNum = Number(row.quantity);
              const overCap = needsExisting && row.assetId && avail !== null && qtyNum > avail;

              return (
                <div key={row.key} className="rounded-xl border bg-muted/20 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-muted-foreground">Request Item #{idx + 1}</span>
                    {rows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                        className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                        aria-label={`Remove item ${idx + 1}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Request Type *</Label>
                      <Select
                        value={row.requestType}
                        onValueChange={(v) => {
                          const nextType = v as HostelAssetRequestType;
                          updateRow(row.key, {
                            requestType: nextType,
                            assetId: row.assetId,
                          });
                        }}
                      >
                        <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="DAMAGED_REPLACEMENT">Damaged Replacement</SelectItem>
                          <SelectItem value="NEW_REQUIREMENT">New Asset Needed</SelectItem>
                          <SelectItem value="REPAIR">Repair</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">
                        {needsExisting ? "Block Asset *" : "Existing Asset or New Item"}
                      </Label>
                      {needsExisting ? (
                        <Select
                          value={row.assetId || "__PICK__"}
                          onValueChange={(v) => {
                            if (v === "__PICK__") {
                              updateRow(row.key, { assetId: "", assetName: "" });
                              return;
                            }
                            const picked = assetById.get(v);
                            updateRow(row.key, { assetId: v, assetName: picked?.name ?? "" });
                          }}
                        >
                          <SelectTrigger className="bg-background"><SelectValue placeholder="Select block asset" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__PICK__">Select an existing asset...</SelectItem>
                            {blockAssets.map((a) => {
                              const w = Math.max(0, a.totalCount - a.damagedCount);
                              return (
                                <SelectItem key={a.id} value={a.id} disabled={w === 0}>
                                  {a.name} — {w} working / {a.totalCount} total
                                </SelectItem>
                              );
                            })}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Select
                          value={row.assetId || "__NEW__"}
                          onValueChange={(v) => {
                            const id = v === "__NEW__" ? "" : v;
                            const picked = assetById.get(id);
                            updateRow(row.key, { assetId: id, assetName: picked ? picked.name : "" });
                          }}
                        >
                          <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__NEW__">Brand New Item</SelectItem>
                            {blockAssets.map((a) => (
                              <SelectItem key={a.id} value={a.id}>
                                {a.name} (Add to existing · {a.totalCount} total)
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </div>
                  </div>

                  {needsExisting && blockAssets.length === 0 && (
                    <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
                      No assets found in this block yet. Add block assets first, or switch Request Type to New Asset Needed.
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px] gap-3">
                    {!needsExisting && !row.assetId ? (
                      <div className="space-y-1">
                        <Label className="text-xs">Asset Name *</Label>
                        <Input
                          value={row.assetName}
                          onChange={(e) => updateRow(row.key, { assetName: e.target.value })}
                          placeholder="e.g. Ceiling Fan, Water Dispenser"
                        />
                      </div>
                    ) : (
                      <div className="flex items-end">
                        <p className="text-xs text-muted-foreground pb-2">
                          {needsExisting
                            ? row.assetId
                              ? `Available working: ${avail ?? 0} · Raising this request marks these units damaged until fulfilled.`
                              : "Pick a block asset above to mark units for replacement or repair."
                            : `Additional units will be added to "${row.assetName}" once approved and fulfilled.`}
                        </p>
                      </div>
                    )}
                    <div className="space-y-1">
                      <Label className="text-xs">Quantity Needed *</Label>
                      <Input
                        type="number"
                        min={1}
                        max={needsExisting && avail !== null && avail > 0 ? avail : undefined}
                        value={row.quantity}
                        onChange={(e) => updateRow(row.key, { quantity: e.target.value })}
                      />
                    </div>
                  </div>

                  {overCap && (
                    <p className="text-xs font-medium text-destructive">
                      Only {avail} working {row.assetName || "unit"}(s) available in this block.
                    </p>
                  )}

                  <div className="space-y-1">
                    <Label className="text-xs">Damage Details / Reason *</Label>
                    <Textarea
                      rows={2}
                      value={row.reason}
                      onChange={(e) => updateRow(row.key, { reason: e.target.value })}
                      placeholder={
                        row.requestType === "NEW_REQUIREMENT"
                          ? "Explain why these additional/new items are needed."
                          : "Describe which units are damaged and why replacement/repair is needed."
                      }
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button type="button" size="sm" variant="outline" disabled={rows.length >= 25} onClick={addRow}>
              <Plus className="h-3.5 w-3.5 mr-1.5" />
              Add Another Item
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
              <Button onClick={submit} disabled={busy}>
                {busy ? "Submitting..." : rows.length > 1 ? `Submit ${rows.length} Requests` : "Submit Request"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ReviewRequestDialog({
  target, onClose, onSaved,
}: {
  target: { req: HostelAssetRequest; action: "APPROVE" | "REJECT" };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reviewNote, setReviewNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try {
      await api(`/api/hostel/assets/requests/${target.req.id}`, "PATCH", {
        action: target.action,
        reviewNote,
      });
      toast({ title: target.action === "APPROVE" ? "Asset request approved." : "Asset request rejected." });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{target.action === "APPROVE" ? "Approve" : "Reject"} Asset Request</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-sm">
            <strong>{target.req.assetName}</strong> · Qty: {target.req.quantity} ({REQ_TYPE_LABEL[target.req.requestType]})
          </p>
          <p className="text-xs text-muted-foreground">Reason: {target.req.reason}</p>
          <div className="space-y-1">
            <Label className="text-xs">Remarks (optional)</Label>
            <Textarea rows={2} value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} placeholder="Add approval or rejection note" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button variant={target.action === "REJECT" ? "destructive" : "default"} onClick={confirm} disabled={busy}>
              {busy ? "Saving..." : target.action === "APPROVE" ? "Approve Request" : "Reject Request"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
