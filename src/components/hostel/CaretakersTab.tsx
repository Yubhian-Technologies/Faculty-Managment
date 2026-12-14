"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Avatar } from "@/components/shared/Avatar";
import { AvatarUploadField } from "@/components/shared/AvatarUploadField";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { api } from "@/lib/theatre/client";
import type { BlockSummary } from "@/lib/hostel/server";
import type { HostelCaretaker, HostelCaretakerAssignmentScope, HostelCaretakerLeave, HostelRoom, HostelSupportRole } from "@/types/hostel";
import type { HostelMode } from "./HostelConsole";

const sel = "h-9 rounded-md border bg-background px-2 text-sm";
const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request.", variant: "destructive" });

function assignmentSummary(c: HostelCaretaker, blockName: string, roomMap: Map<string, HostelRoom>): string {
  if (c.assignment.scope === "BLOCK") return `${blockName} (All rooms)`;
  if (c.assignment.scope === "FLOORS") {
    const fls = c.assignment.floors.map((f) => (f === 0 ? "Ground" : `Floor ${f}`)).join(", ");
    return `${blockName} · Floors: ${fls || "None"}`;
  }
  const rms = c.assignment.roomIds.map((id) => roomMap.get(id)?.roomNo ?? id).join(", ");
  return `${blockName} · Rooms: ${rms || "None"}`;
}

export function CaretakersTab({ mode, blocks }: { mode: HostelMode; blocks: BlockSummary[] }) {
  const qc = useQueryClient();
  const canEdit = mode === "warden";
  const [blockFilter, setBlockFilter] = useState("");
  const [formOpen, setFormOpen] = useState<{ open: boolean; edit?: HostelCaretaker }>({ open: false });
  const [assignTarget, setAssignTarget] = useState<HostelCaretaker | null>(null);
  const [leaveTarget, setLeaveTarget] = useState<HostelCaretaker | null>(null);

  const caretakersQ = useQuery({
    queryKey: ["hostel", "caretakers", blockFilter],
    refetchOnMount: "always",
    queryFn: () => api<{ caretakers: HostelCaretaker[] }>(`/api/hostel/caretakers${blockFilter ? `?blockId=${blockFilter}` : ""}`),
  });
  const leavesQ = useQuery({
    queryKey: ["hostel", "caretaker-leaves", blockFilter],
    refetchOnMount: "always",
    queryFn: () => api<{ leaves: HostelCaretakerLeave[] }>(`/api/hostel/caretakers/leaves${blockFilter ? `?blockId=${blockFilter}` : ""}`),
  });
  const roomsQ = useQuery({
    queryKey: ["hostel", "rooms", "all"],
    refetchOnMount: "always",
    queryFn: () => api<{ rooms: HostelRoom[] }>("/api/hostel/rooms"),
  });

  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  const roomMap = new Map((roomsQ.data?.rooms ?? []).map((r) => [r.id, r]));
  const caretakers = caretakersQ.data?.caretakers ?? [];
  const leaves = leavesQ.data?.leaves ?? [];
  const activeLeaveFor = (id: string) => leaves.find((l) => l.caretakerId === id && l.status === "ACTIVE");
  const reload = () => {
    void qc.invalidateQueries({ queryKey: ["hostel"] });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select className={sel} value={blockFilter} onChange={(e) => setBlockFilter(e.target.value)}>
            <option value="">All Assigned Blocks</option>
            {blocks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          {!canEdit && <Badge variant="outline">View Only (Managed by Wardens)</Badge>}
        </div>
        {canEdit && (
          <Button size="sm" onClick={() => setFormOpen({ open: true })} disabled={!blocks.length}>
            Add Caretaker / Ayah
          </Button>
        )}
      </div>

      {!blocks.length && <p className="text-sm text-muted-foreground">No hostel blocks assigned yet.</p>}

      {(caretakersQ.isError || leavesQ.isError) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{caretakersQ.error instanceof Error ? caretakersQ.error.message : leavesQ.error instanceof Error ? leavesQ.error.message : "Unable to load caretakers."}</span>
          <Button size="sm" variant="outline" onClick={reload}>Retry</Button>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {caretakers.map((c) => {
          const bName = blockMap.get(c.blockId)?.name ?? c.blockId;
          const onLeave = activeLeaveFor(c.id);
          return (
            <div key={c.id} className={`rounded-xl border bg-card p-4 space-y-3 ${c.active ? "" : "opacity-65"}`}>
              <div className="flex items-start gap-3">
                <Avatar name={c.name} photoUrl={c.photoUrl} size="md" />
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold truncate">{c.name}</p>
                    <Badge variant="outline">{c.role === "CARETAKER" ? "Caretaker" : "Ayah"}</Badge>
                    {!c.active && <Badge variant="secondary">Inactive</Badge>}
                    {onLeave && <Badge variant="destructive">On Leave</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">Mobile: {c.mobile} · Aadhar: {c.aadharNumber}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Assigned: {assignmentSummary(c, bName, roomMap)}</p>
                </div>
              </div>

              {onLeave && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-amber-900">
                      Leave: {onLeave.fromDate} to {onLeave.toDate} · Replacement: {onLeave.replacementName}
                    </span>
                    {canEdit && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={async () => {
                          try {
                            await api(`/api/hostel/caretakers/leaves/${onLeave.id}`, "PATCH");
                            toast({ title: "Leave marked as ended." });
                            reload();
                          } catch (e) { fail(e); }
                        }}
                      >
                        End Leave
                      </Button>
                    )}
                  </div>
                  <p className="text-amber-800">Reason: {onLeave.reason}</p>
                </div>
              )}

              {canEdit && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" variant="outline" onClick={() => setFormOpen({ open: true, edit: c })}>Edit Profile</Button>
                  <Button size="sm" variant="outline" onClick={() => setAssignTarget(c)}>Assign Rooms</Button>
                  {c.active && <Button size="sm" variant="outline" onClick={() => setLeaveTarget(c)}>Record Leave</Button>}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      try {
                        await api(`/api/hostel/caretakers/${c.id}`, "PATCH", { active: !c.active });
                        toast({ title: c.active ? "Marked inactive." : "Marked active." });
                        reload();
                      } catch (e) { fail(e); }
                    }}
                  >
                    {c.active ? "Deactivate" : "Activate"}
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {!caretakers.length && !caretakersQ.isError && blocks.length > 0 && (
        <p className="text-sm text-muted-foreground">{caretakersQ.isLoading ? "Loading..." : "No caretakers or ayahs added yet."}</p>
      )}

      {leaves.length > 0 && (
        <div className="rounded-xl border bg-card p-4 space-y-2">
          <p className="font-semibold">Leave &amp; Replacement Log</p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left">
                  <th className="p-2">Staff</th>
                  <th className="p-2">Block</th>
                  <th className="p-2">Dates</th>
                  <th className="p-2">Replacement</th>
                  <th className="p-2">Reason</th>
                  <th className="p-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {leaves.map((l) => (
                  <tr key={l.id} className="border-b last:border-0">
                    <td className="p-2 font-medium">{l.caretakerName} ({l.caretakerRole === "CARETAKER" ? "Caretaker" : "Ayah"})</td>
                    <td className="p-2">{blockMap.get(l.blockId)?.name ?? l.blockId}</td>
                    <td className="p-2 whitespace-nowrap">{l.fromDate} → {l.toDate}</td>
                    <td className="p-2">{l.replacementName}</td>
                    <td className="p-2">{l.reason}</td>
                    <td className="p-2"><Badge variant={l.status === "ACTIVE" ? "destructive" : "secondary"}>{l.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {formOpen.open && (
        <CaretakerProfileDialog
          blocks={blocks}
          edit={formOpen.edit}
          onClose={() => setFormOpen({ open: false })}
          onSaved={() => { setFormOpen({ open: false }); reload(); }}
        />
      )}

      {assignTarget && (
        <CaretakerAssignDialog
          caretaker={assignTarget}
          block={blockMap.get(assignTarget.blockId)}
          rooms={(roomsQ.data?.rooms ?? []).filter((r) => r.blockId === assignTarget.blockId && r.active)}
          onClose={() => setAssignTarget(null)}
          onSaved={() => { setAssignTarget(null); reload(); }}
        />
      )}

      {leaveTarget && (
        <CaretakerLeaveDialog
          caretaker={leaveTarget}
          candidates={caretakers.filter((x) => x.active && x.id !== leaveTarget.id && x.blockId === leaveTarget.blockId)}
          onClose={() => setLeaveTarget(null)}
          onSaved={() => { setLeaveTarget(null); reload(); }}
        />
      )}
    </div>
  );
}

function CaretakerProfileDialog({
  blocks, edit, onClose, onSaved,
}: {
  blocks: BlockSummary[];
  edit?: HostelCaretaker;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(edit?.name ?? "");
  const [role, setRole] = useState<HostelSupportRole>(edit?.role ?? "CARETAKER");
  const [mobile, setMobile] = useState(edit?.mobile ?? "");
  const [aadharNumber, setAadharNumber] = useState(edit?.aadharNumber ?? "");
  const [blockId, setBlockId] = useState(edit?.blockId ?? blocks[0]?.id ?? "");
  const [photoUrl, setPhotoUrl] = useState(edit?.photoUrl ?? "");
  const [photoTargetId] = useState(() => edit?.id ?? `caretaker_${Date.now()}`);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const payload = { name, role, mobile, aadharNumber, blockId, photoUrl };
      if (edit) await api(`/api/hostel/caretakers/${edit.id}`, "PATCH", payload);
      else await api("/api/hostel/caretakers", "POST", payload);
      toast({ title: edit ? "Profile updated." : "Caretaker / Ayah added." });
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
        <DialogHeader><DialogTitle>{edit ? "Edit Caretaker / Ayah" : "Add Caretaker / Ayah"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="flex justify-center">
            <AvatarUploadField
              name={name || "Staff"}
              photoUrl={photoUrl}
              targetId={photoTargetId}
              onUploaded={setPhotoUrl}
              onDeleted={() => setPhotoUrl("")}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Full Name *</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Role *</Label>
              <select className={`${sel} w-full`} value={role} onChange={(e) => setRole(e.target.value as HostelSupportRole)}>
                <option value="CARETAKER">Caretaker</option>
                <option value="AYAH">Ayah</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Assigned Hostel *</Label>
              <select className={`${sel} w-full`} value={blockId} onChange={(e) => setBlockId(e.target.value)}>
                {blocks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Mobile Number *</Label>
              <Input value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="10-digit mobile" maxLength={10} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Aadhar Number *</Label>
              <Input value={aadharNumber} onChange={(e) => setAadharNumber(e.target.value)} placeholder="12-digit Aadhar" maxLength={12} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={save} disabled={busy}>{busy ? "Saving..." : "Save"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CaretakerAssignDialog({
  caretaker, block, rooms, onClose, onSaved,
}: {
  caretaker: HostelCaretaker;
  block?: BlockSummary;
  rooms: HostelRoom[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [scope, setScope] = useState<HostelCaretakerAssignmentScope>(caretaker.assignment.scope);
  const [floors, setFloors] = useState<number[]>(caretaker.assignment.floors);
  const [roomIds, setRoomIds] = useState<string[]>(caretaker.assignment.roomIds);
  const [busy, setBusy] = useState(false);
  const sortedRooms = [...rooms].sort((a, b) => a.floor - b.floor || a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true }));

  async function save() {
    setBusy(true);
    try {
      await api(`/api/hostel/caretakers/${caretaker.id}`, "PATCH", {
        blockId: caretaker.blockId,
        assignment: { scope, floors, roomIds },
      });
      toast({ title: "Room assignment updated." });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg">
        <DialogHeader><DialogTitle>Assign Rooms — {caretaker.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs">Assignment Scope ({block?.name})</Label>
            <select className={`${sel} w-full`} value={scope} onChange={(e) => setScope(e.target.value as HostelCaretakerAssignmentScope)}>
              <option value="BLOCK">Entire Hostel Block</option>
              <option value="FLOORS">Specific Floor(s)</option>
              <option value="ROOMS">Specific Room(s)</option>
            </select>
          </div>

          {scope === "FLOORS" && (
            <div className="flex flex-wrap gap-3 rounded-lg border p-3">
              {Array.from({ length: block?.floors ?? 1 }, (_, f) => (
                <label key={f} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={floors.includes(f)}
                    onChange={(e) => setFloors(e.target.checked ? [...floors, f] : floors.filter((x) => x !== f))}
                  />
                  {f === 0 ? "Ground Floor" : `Floor ${f}`}
                </label>
              ))}
            </div>
          )}

          {scope === "ROOMS" && (
            <div className="max-h-56 overflow-y-auto grid grid-cols-3 gap-2 rounded-lg border p-3">
              {sortedRooms.map((r) => (
                <label key={r.id} className="flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={roomIds.includes(r.id)}
                    onChange={(e) => setRoomIds(e.target.checked ? [...roomIds, r.id] : roomIds.filter((x) => x !== r.id))}
                  />
                  {r.roomNo} (F{r.floor})
                </label>
              ))}
              {!sortedRooms.length && <p className="col-span-3 text-xs text-muted-foreground">No rooms in this block yet.</p>}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={save} disabled={busy}>{busy ? "Saving..." : "Save Assignment"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CaretakerLeaveDialog({
  caretaker, candidates, onClose, onSaved,
}: {
  caretaker: HostelCaretaker;
  candidates: HostelCaretaker[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [replacementId, setReplacementId] = useState(candidates[0]?.id ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await api("/api/hostel/caretakers/leaves", "POST", {
        caretakerId: caretaker.id,
        replacementId,
        fromDate,
        toDate,
        reason,
      });
      toast({ title: "Leave and replacement recorded." });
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
        <DialogHeader><DialogTitle>Record Leave — {caretaker.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">From Date *</Label>
              <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">To Date *</Label>
              <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Replacement Caretaker / Ayah *</Label>
            <select className={`${sel} w-full`} value={replacementId} onChange={(e) => setReplacementId(e.target.value)}>
              {candidates.length === 0 && <option value="">No other active staff in this block</option>}
              {candidates.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.role === "CARETAKER" ? "Caretaker" : "Ayah"})</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Reason for Leave &amp; Replacement *</Label>
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. On medical leave; assigned replacement for Block A." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy || !replacementId}>{busy ? "Saving..." : "Record Leave"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
