"use client";

import { useEffect, useState } from "react";
import { Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { cn, dmy, formatDateTime } from "@/lib/utils";
import { MAX_GOVT_INSTALMENT, type ReleaseState } from "@/lib/fees/rules";
import { ReleaseSummary } from "./ReleaseStatus";

// Scholarship Cell > a FR student's fee reimbursement: the status, every release recorded (reversed ones kept, with
// the reason), Record Release (one student - the same check as the Government Receipts upload) and Reverse.
// APIs: GET/POST /api/college/fees/scholarship/releases, POST /api/college/fees/scholarship/received.

interface Release { creditId: string; receivedOn: string; reference: string; scheme: string; amount: number; instalment: number | null; createdAt: string; byName: string; reversed: { at: string; byName: string; reason: string } | null }
interface Data { account: { id: string; rollNumber: string; name: string; academicYear: string; govtShare: number; govtReceived: number }; release: ReleaseState | null; releases: Release[] }

const rupee = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

export function StudentReleaseDialog({ collegeId, accountId, onClose, onChanged }: { collegeId: string; accountId: string; onClose: () => void; onChanged: () => void }) {
  const qc = `collegeId=${encodeURIComponent(collegeId)}`;
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState({ amount: "", receivedOn: todayIst(), reference: "", scheme: "", instalment: "", allowExcess: false, excessReason: "" });
  const [reverse, setReverse] = useState<Release | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    fetch(`/api/college/fees/scholarship/releases?accountId=${encodeURIComponent(accountId)}&${qc}`)
      .then(async (res) => { const j = await res.json(); if (!res.ok) throw new Error(j.error ?? "Unable to load the releases."); return j as Data; })
      .then((j) => { if (live) setD(j); })
      .catch((e: Error) => { if (live) toast({ variant: "destructive", title: e.message }); });
    return () => { live = false; };
  }, [accountId, qc, tick]);
  const load = () => setTick((n) => n + 1);

  const amount = Number(f.amount);
  const excess = !!d && Number.isInteger(amount) && amount > 0 && d.account.govtReceived + amount > d.account.govtShare;

  async function record() {
    if (!d) return;
    if (!Number.isInteger(amount) || amount <= 0) { toast({ variant: "destructive", title: "Enter the amount in whole rupees." }); return; }
    if (!f.instalment) { toast({ variant: "destructive", title: "Select the government instalment." }); return; }
    if (!f.reference.trim()) { toast({ variant: "destructive", title: "Enter the reference (government order / UTR)." }); return; }
    if (excess && (!f.allowExcess || !f.excessReason.trim())) { toast({ variant: "destructive", title: "This is more than the government's share. Tick Allow Excess and give a reason." }); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/college/fees/scholarship/received?${qc}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ academicYear: d.account.academicYear, receivedOn: f.receivedOn, reference: f.reference, scheme: f.scheme, apply: true, rows: [{ rollNumber: d.account.rollNumber, amount, instalment: Number(f.instalment) }], allowExcess: f.allowExcess, excessReason: f.excessReason }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Unable to record the release.");
      toast({ variant: "success", title: `Release of ${rupee(amount)} recorded.` });
      setF({ ...f, amount: "", reference: "", instalment: "", allowExcess: false, excessReason: "" });
      load(); onChanged();
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  }

  async function doReverse() {
    if (!reverse || !d) return;
    if (!reason.trim()) { toast({ variant: "destructive", title: "Enter the reason for reversing it." }); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/college/fees/scholarship/releases?${qc}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ creditId: reverse.creditId, accountId: d.account.id, reason }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Unable to reverse the release.");
      toast({ variant: "success", title: `Release of ${rupee(reverse.amount)} reversed.` });
      setReverse(null); setReason("");
      load(); onChanged();
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Fee Reimbursement{d ? ` - ${d.account.name}` : ""}</DialogTitle>
          <DialogDescription>{d ? `${d.account.rollNumber} · ${d.account.academicYear} · government share ${rupee(d.account.govtShare)}` : "Loading..."}</DialogDescription>
        </DialogHeader>
        {!d ? <div className="h-32 animate-pulse rounded-lg bg-muted" /> : <div className="space-y-4">
          {d.release ? <ReleaseSummary release={d.release} /> : <p className="text-sm text-muted-foreground">This student is not FR, or has no government share.</p>}

          <div className="space-y-2">
            <p className="text-sm font-semibold">Releases</p>
            {d.releases.length === 0 ? <p className="text-sm text-muted-foreground">Nothing released yet.</p> : (
              <div className="overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 text-left text-xs text-muted-foreground"><tr>{["Instalment", "Received On", "Amount", "Reference", "Entered By", ""].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
                  <tbody className="divide-y">{d.releases.map((r) => (
                    <tr key={`${r.creditId}`} className={cn(r.reversed && "text-muted-foreground")}>
                      <td className="px-3 py-1.5">{r.instalment ? `Instalment ${r.instalment}` : "-"}</td>
                      <td className="px-3 py-1.5">{dmy(r.receivedOn)}</td>
                      <td className={cn("px-3 py-1.5 tabular-nums", r.reversed && "line-through")}>{rupee(r.amount)}</td>
                      <td className="px-3 py-1.5 text-xs">{r.reference}{r.scheme && <span className="block text-[11px] text-muted-foreground">{r.scheme}</span>}</td>
                      <td className="px-3 py-1.5 text-xs">{r.byName}<span className="block text-[11px] text-muted-foreground">{formatDateTime(new Date(r.createdAt))}</span></td>
                      <td className="px-3 py-1.5 text-right text-xs">
                        {r.reversed
                          ? <span>Reversed by {r.reversed.byName}: {r.reversed.reason}</span>
                          : <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setReverse(r); setReason(""); }}><Undo2 className="mr-1 h-3.5 w-3.5" />Reverse</Button>}
                      </td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </div>

          {reverse && (
            <div className="space-y-2 rounded-md border border-destructive/40 p-3">
              <p className="text-sm font-medium">Reverse the release of {rupee(reverse.amount)} on {dmy(reverse.receivedOn)}?</p>
              <p className="text-xs text-muted-foreground">It stays listed as reversed; the amount released goes down by {rupee(reverse.amount)}.</p>
              <Input value={reason} placeholder="Reason (e.g. entered against the wrong student)" onChange={(e) => setReason(e.target.value)} />
              <div className="flex justify-end gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => setReverse(null)}>Cancel</Button><Button size="sm" variant="destructive" loading={busy} onClick={() => void doReverse()}>Reverse Release</Button></div>
            </div>
          )}

          {d.release && (
            <div className="space-y-3 rounded-md border p-3">
              <p className="text-sm font-semibold">Record Release</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1"><Label className="text-xs">Government Instalment</Label><select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.instalment} onChange={(e) => setF({ ...f, instalment: e.target.value })}><option value="">Select</option>{Array.from({ length: MAX_GOVT_INSTALMENT }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Instalment {n}</option>)}</select></div>
                <div className="space-y-1"><Label className="text-xs">Amount Released</Label><Input inputMode="numeric" value={f.amount} placeholder={d.release.pending ? String(d.release.pending) : "0"} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d]/g, "") })} /></div>
                <div className="space-y-1"><Label className="text-xs">Received On</Label><Input type="date" value={f.receivedOn} max={todayIst()} onChange={(e) => setF({ ...f, receivedOn: e.target.value })} /></div>
                <div className="space-y-1"><Label className="text-xs">Reference (GO / UTR)</Label><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></div>
                <div className="space-y-1"><Label className="text-xs">Scheme (optional)</Label><Input value={f.scheme} onChange={(e) => setF({ ...f, scheme: e.target.value })} /></div>
              </div>
              {excess && (
                <div className="space-y-2 rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
                  <p>This makes the amount released {rupee(d.account.govtReceived + amount)}, more than the government&apos;s share of {rupee(d.account.govtShare)}.</p>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={f.allowExcess} onChange={(e) => setF({ ...f, allowExcess: e.target.checked })} />Allow Excess</label>
                  {f.allowExcess && <Input value={f.excessReason} placeholder="Reason" onChange={(e) => setF({ ...f, excessReason: e.target.value })} />}
                </div>
              )}
              <div className="flex justify-end"><Button loading={busy && !reverse} disabled={busy} onClick={() => void record()}>Record Release</Button></div>
            </div>
          )}
        </div>}
        <DialogFooter><Button variant="outline" disabled={busy} onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
