"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { api } from "@/lib/theatre/client";
import type { BlockSummary } from "@/lib/hostel/server";
import type {
  HostelAsset, HostelAssetRequest, HostelAssetRequestStatus, HostelAssetRequestType, HostelRoom,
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
  return new Date(ms).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
}

export function AssetManagementTab({ mode, blocks }: { mode: HostelMode; blocks: BlockSummary[] }) {
  const qc = useQueryClient();
  const isWarden = mode === "warden";
  const isUpper = mode === "dcw" || mode === "admin";
  const [subTab, setSubTab] = useState<"inventory" | "requests">("inventory");
  const [blockFilter, setBlockFilter] = useState("ALL");
  const [addOpen, setAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<HostelAsset | null>(null);
  const [reqOpen, setReqOpen] = useState<{ open: boolean; asset?: HostelAsset }>({ open: false });
  const [reviewTarget, setReviewTarget] = useState<{ req: HostelAssetRequest; action: "APPROVE" | "REJECT" } | null>(null);

  const blockParam = blockFilter !== "ALL" ? blockFilter : "";
  const q = useQuery({
    queryKey: ["hostel", "assets", blockParam],
    refetchOnMount: "always",
    queryFn: () => api<{ assets: HostelAsset[]; requests: HostelAssetRequest[] }>(
      `/api/hostel/assets${blockParam ? `?blockId=${blockParam}` : ""}`,
    ),
  });
  const roomsQ = useQuery({
    queryKey: ["hostel", "rooms", "all"],
    refetchOnMount: "always",
    queryFn: () => api<{ rooms: HostelRoom[] }>("/api/hostel/rooms"),
  });

  const blockMap = useMemo(() => new Map(blocks.map((b) => [b.id, b])), [blocks]);
  const assets = useMemo(() => q.data?.assets ?? [], [q.data]);
  const requests = useMemo(() => q.data?.requests ?? [], [q.data]);
  const reload = () => { void qc.invalidateQueries({ queryKey: ["hostel"] }); };

  const totals = useMemo(() => {
    let total = 0;
    let damaged = 0;
    for (const a of assets) {
      total += a.totalCount;
      damaged += a.damagedCount;
    }
    const pending = requests.filter((r) => r.status === "PENDING").length;
    return { total, working: total - damaged, damaged, pending };
  }, [assets, requests]);

  async function fulfill(req: HostelAssetRequest) {
    try {
      await api(`/api/hostel/assets/requests/${req.id}`, "PATCH", { action: "FULFILL" });
      toast({ title: "Request marked as fulfilled and stock updated." });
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
                <SelectValue placeholder="All Assigned Blocks" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Assigned Blocks</SelectItem>
                {blocks.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {!isWarden && <Badge variant="outline" className="h-9 px-3">Inventory View Only (Maintained by Wardens)</Badge>}
        </div>
        {isWarden && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setReqOpen({ open: true })} disabled={!blocks.length}>
              Raise Asset Request
            </Button>
            <Button onClick={() => setAddOpen(true)} disabled={!blocks.length}>
              Add Asset
            </Button>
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
                  <th className="p-2">Location</th>
                  <th className="p-2">Total</th>
                  <th className="p-2">Working</th>
                  <th className="p-2">Damaged</th>
                  <th className="p-2">Notes</th>
                  {isWarden && <th className="p-2 text-right">Action</th>}
                </tr>
              </thead>
              <tbody>
                {assets.map((a) => (
                  <tr key={a.id} className="border-b last:border-0">
                    <td className="p-2 font-medium">{a.name}</td>
                    <td className="p-2">{blockMap.get(a.blockId)?.name ?? a.blockId}</td>
                    <td className="p-2 text-xs text-muted-foreground">{a.roomNo ? `Room ${a.roomNo}` : "Entire Block"}</td>
                    <td className="p-2">{a.totalCount}</td>
                    <td className="p-2 text-emerald-700 font-medium">{a.totalCount - a.damagedCount}</td>
                    <td className="p-2">{a.damagedCount > 0 ? <Badge variant="destructive">{a.damagedCount}</Badge> : "0"}</td>
                    <td className="p-2 text-xs text-muted-foreground">{a.notes || "—"}</td>
                    {isWarden && (
                      <td className="p-2 text-right whitespace-nowrap space-x-1.5">
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setEditTarget(a)}>
                          Update
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setReqOpen({ open: true, asset: a })}>
                          Request
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
                {!assets.length && !q.isError && (
                  <tr>
                    <td className="p-4 text-muted-foreground" colSpan={isWarden ? 8 : 7}>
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
                {requests.map((r) => (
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
                      <Badge variant={REQ_STATUS_VARIANT[r.status]}>{r.status}</Badge>
                      {r.reviewedByName && (
                        <p className="text-[11px] text-muted-foreground mt-0.5">by {r.reviewedByName}</p>
                      )}
                    </td>
                    <td className="p-2 text-right whitespace-nowrap space-x-1.5">
                      {isUpper && r.status === "PENDING" && (
                        <>
                          <Button size="sm" className="h-7 px-2.5 text-xs" onClick={() => setReviewTarget({ req: r, action: "APPROVE" })}>
                            Approve
                          </Button>
                          <Button size="sm" variant="destructive" className="h-7 px-2.5 text-xs" onClick={() => setReviewTarget({ req: r, action: "REJECT" })}>
                            Reject
                          </Button>
                        </>
                      )}
                      {r.status === "APPROVED" && (
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => fulfill(r)}>
                          Mark Fulfilled
                        </Button>
                      )}
                      {r.status !== "APPROVED" && !(isUpper && r.status === "PENDING") && (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
                {!requests.length && !q.isError && (
                  <tr>
                    <td className="p-4 text-muted-foreground" colSpan={9}>
                      {q.isLoading ? "Loading..." : "No asset requests raised yet."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {addOpen && (
        <AssetFormDialog
          blocks={blocks}
          rooms={roomsQ.data?.rooms ?? []}
          defaultBlockId={blockParam || blocks[0]?.id || ""}
          onClose={() => setAddOpen(false)}
          onSaved={() => { setAddOpen(false); reload(); }}
        />
      )}

      {editTarget && (
        <AssetFormDialog
          blocks={blocks}
          rooms={roomsQ.data?.rooms ?? []}
          defaultBlockId={editTarget.blockId}
          edit={editTarget}
          onClose={() => setEditTarget(null)}
          onSaved={() => { setEditTarget(null); reload(); }}
        />
      )}

      {reqOpen.open && (
        <AssetRequestDialog
          blocks={blocks}
          assets={assets}
          defaultBlockId={reqOpen.asset?.blockId ?? (blockParam || blocks[0]?.id || "")}
          defaultAsset={reqOpen.asset}
          onClose={() => setReqOpen({ open: false })}
          onSaved={() => { setReqOpen({ open: false }); reload(); }}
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

function AssetFormDialog({
  blocks, rooms, defaultBlockId, edit, onClose, onSaved,
}: {
  blocks: BlockSummary[];
  rooms: HostelRoom[];
  defaultBlockId: string;
  edit?: HostelAsset;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [blockId, setBlockId] = useState(defaultBlockId);
  const [roomId, setRoomId] = useState(edit?.roomId ?? "");
  const [name, setName] = useState(edit?.name ?? "");
  const [totalCount, setTotalCount] = useState(edit ? String(edit.totalCount) : "10");
  const [damagedCount, setDamagedCount] = useState(edit ? String(edit.damagedCount) : "0");
  const [notes, setNotes] = useState(edit?.notes ?? "");
  const [busy, setBusy] = useState(false);

  const blockRooms = rooms
    .filter((r) => r.blockId === blockId && r.active)
    .sort((a, b) => a.floor - b.floor || a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true }));

  async function submit() {
    setBusy(true);
    try {
      const payload = {
        blockId,
        roomId,
        name,
        totalCount: Number(totalCount),
        damagedCount: Number(damagedCount || 0),
        notes,
      };
      if (edit) await api(`/api/hostel/assets/${edit.id}`, "PATCH", payload);
      else await api("/api/hostel/assets", "POST", payload);
      toast({ title: edit ? "Asset updated." : "Asset added." });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md">
        <DialogHeader><DialogTitle>{edit ? `Update ${edit.name}` : "Add Block Asset"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          {!edit && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Hostel Block *</Label>
                <Select value={blockId} onValueChange={(v) => { setBlockId(v); setRoomId(""); }}>
                  <SelectTrigger className="bg-background"><SelectValue placeholder="Select block" /></SelectTrigger>
                  <SelectContent>
                    {blocks.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Placement</Label>
                <Select value={roomId || "__ENTIRE__"} onValueChange={(v) => setRoomId(v === "__ENTIRE__" ? "" : v)}>
                  <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__ENTIRE__">Entire Block</SelectItem>
                    {blockRooms.map((r) => <SelectItem key={r.id} value={r.id}>Room {r.roomNo}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          <div className="space-y-1">
            <Label className="text-xs">Asset Name *</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mat, Fan, Cot" />
            {!edit && (
              <div className="flex flex-wrap gap-1 pt-1">
                {COMMON_ASSETS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setName(item)}
                    className="rounded-md border px-2 py-0.5 text-[11px] hover:bg-accent"
                  >
                    {item}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Total Quantity *</Label>
              <Input type="number" min={1} value={totalCount} onChange={(e) => setTotalCount(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Damaged Count</Label>
              <Input type="number" min={0} value={damagedCount} onChange={(e) => setDamagedCount(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs">Condition / Notes</Label>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional condition or repair note" />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "Saving..." : "Save"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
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
  const [assetId, setAssetId] = useState(defaultAsset?.id ?? "");
  const [assetName, setAssetName] = useState(defaultAsset?.name ?? "");
  const [requestType, setRequestType] = useState<HostelAssetRequestType>(defaultAsset && defaultAsset.damagedCount > 0 ? "DAMAGED_REPLACEMENT" : "NEW_REQUIREMENT");
  const [quantity, setQuantity] = useState(defaultAsset && defaultAsset.damagedCount > 0 ? String(defaultAsset.damagedCount) : "1");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const blockAssets = assets.filter((a) => a.blockId === blockId);

  async function submit() {
    setBusy(true);
    try {
      await api("/api/hostel/assets/requests", "POST", {
        blockId,
        assetId,
        assetName,
        requestType,
        quantity: Number(quantity),
        reason,
      });
      toast({ title: "Asset request submitted to upper authority." });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md">
        <DialogHeader><DialogTitle>Raise Asset Request</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Hostel Block *</Label>
              <Select value={blockId} onValueChange={(v) => { setBlockId(v); setAssetId(""); }}>
                <SelectTrigger className="bg-background"><SelectValue placeholder="Select block" /></SelectTrigger>
                <SelectContent>
                  {blocks.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Request Type *</Label>
              <Select value={requestType} onValueChange={(v) => setRequestType(v as HostelAssetRequestType)}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="DAMAGED_REPLACEMENT">Damaged Replacement</SelectItem>
                  <SelectItem value="NEW_REQUIREMENT">New Asset Needed</SelectItem>
                  <SelectItem value="REPAIR">Repair</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Existing Block Asset (optional)</Label>
            <Select
              value={assetId || "__NEW__"}
              onValueChange={(v) => {
                const id = v === "__NEW__" ? "" : v;
                setAssetId(id);
                const picked = blockAssets.find((a) => a.id === id);
                if (picked) setAssetName(picked.name);
              }}
            >
              <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__NEW__">New / Other item</SelectItem>
                {blockAssets.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}{a.roomNo ? ` (Room ${a.roomNo})` : ""} — {a.damagedCount} damaged
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {!assetId && (
            <div className="space-y-1">
              <Label className="text-xs">Asset Name *</Label>
              <Input value={assetName} onChange={(e) => setAssetName(e.target.value)} placeholder="e.g. Ceiling Fan, Mat" />
            </div>
          )}

          <div className="space-y-1">
            <Label className="text-xs">Quantity Needed *</Label>
            <Input type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </div>

          <div className="space-y-1">
            <Label className="text-xs">Damage Details / Reason *</Label>
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Describe the damaged items or requirement for approval." />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "Submitting..." : "Submit Request"}</Button>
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
    <Dialog open onOpenChange={(o) => !o && onClose()}>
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
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button variant={target.action === "REJECT" ? "destructive" : "default"} onClick={confirm} disabled={busy}>
              {busy ? "Saving..." : target.action === "APPROVE" ? "Approve Request" : "Reject Request"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
