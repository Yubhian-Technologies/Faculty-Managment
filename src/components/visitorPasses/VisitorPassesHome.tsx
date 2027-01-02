"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tag } from "@/components/dashboard/DashboardParts";
import { EmptyState } from "@/components/shared/EmptyState";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import { AlertTriangle, Camera, X } from "lucide-react";
import { vpApi, windowText, type PassView } from "./client";
import { emptyVisitor, HostPicker, VisitorFields, visitorBody, type HostValue, type VisitorValue } from "./Fields";
import { PassCard } from "./PassCard";
import { QrScanner } from "./QrScanner";
import { useVisitorContext } from "./useContext";

// Visitor Passes (/visitor-passes, every college staff role): Apply (Faculty / HOD / VP / Principal / College Office),
// My Passes, Approvals (when someone's pass waits on you), Visitors to Meet (scan a visitor who reaches you).
type Tab = "mine" | "apply" | "approvals" | "meet";
const TAB_LABEL: Record<Tab, string> = { mine: "My Passes", apply: "Apply", approvals: "Approvals", meet: "Visitors to Meet" };

function todayIST() { return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); }

export function VisitorPassesHome() {
  const ctx = useVisitorContext();
  const [tab, setTab] = useState<Tab>("mine");
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab") as Tab | null;
    if (t && TAB_LABEL[t]) setTab(t);
  }, []);
  const approvals = useQuery({ queryKey: ["visitor-passes", "approvals"], queryFn: () => vpApi<{ passes: PassView[] }>("/api/college/visitor-passes?view=approvals") });
  const pending = (approvals.data?.passes ?? []).filter((p) => p.status === "PENDING").length;
  const canApply = !!ctx.data?.applicantRole;
  const tabs: Tab[] = [...(canApply ? (["mine", "apply"] as Tab[]) : []), ...((approvals.data?.passes.length ?? 0) > 0 || tab === "approvals" ? (["approvals"] as Tab[]) : []), "meet"];
  const shown = tabs.includes(tab) ? tab : tabs[0];
  const go = (t: Tab) => { setTab(t); window.history.replaceState(null, "", `?tab=${t}`); };

  return (
    <div className="space-y-5">
      <PageHeader title="Visitor Passes" description="Passes for visitors coming to the college: apply, share the pass, and scan your visitor when they reach you." />
      {tabs.length > 1 && <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button key={t} type="button" onClick={() => go(t)}
            className={cn("min-h-10 rounded-full border px-3.5 py-1.5 text-sm font-medium sm:min-h-0", shown === t ? "border-foreground bg-foreground text-background" : "bg-card hover:border-primary")}>
            {TAB_LABEL[t]}{t === "approvals" && pending > 0 ? ` (${pending})` : ""}
          </button>
        ))}
      </div>}
      {shown === "mine" && <PassList view="mine" collegeName={ctx.data?.collegeName} empty="You haven't asked for any visitor pass yet." />}
      {shown === "apply" && ctx.data && <ApplyForm maxDays={ctx.data.maxDays} approvalLabel={ctx.data.approvalLabel} onDone={() => go("mine")} />}
      {shown === "approvals" && <PassList view="approvals" collegeName={ctx.data?.collegeName} empty="No visitor pass is waiting for you." />}
      {shown === "meet" && <MeetTab collegeName={ctx.data?.collegeName} />}
    </div>
  );
}

function PassList({ view, empty, collegeName }: { view: string; empty: string; collegeName?: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["visitor-passes", view], queryFn: () => vpApi<{ passes: PassView[] }>(`/api/college/visitor-passes?view=${view}`), refetchInterval: 60_000 });
  if (q.isLoading) return <div className="h-32 animate-pulse rounded-lg bg-muted" />;
  if (q.isError) return <p className="text-sm text-destructive">{(q.error as Error).message}</p>;
  const list = q.data?.passes ?? [];
  if (!list.length) return <div className="rounded-xl border bg-card"><EmptyState art="visitor" title={empty} /></div>;
  return (
    <div className="space-y-3">
      {list.map((p) => <PassCard key={p.id} pass={p} collegeName={collegeName} onChanged={() => qc.invalidateQueries({ queryKey: ["visitor-passes"] })} />)}
    </div>
  );
}

function ApplyForm({ maxDays, approvalLabel, onDone }: { maxDays: number; approvalLabel: string | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [visitor, setVisitor] = useState<VisitorValue>(emptyVisitor);
  const [someoneElse, setSomeoneElse] = useState(false);
  const [host, setHost] = useState<HostValue>(null);
  const [validFrom, setValidFrom] = useState(todayIST());
  const [validTo, setValidTo] = useState("");
  const [fromTime, setFromTime] = useState("09:00");
  const [toTime, setToTime] = useState("17:00");
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const pickPhoto = (f: File | null) => {
    if (f && f.size > 3 * 1024 * 1024) { toast({ variant: "destructive", title: "The photo must be 3 MB or smaller." }); return; }
    setPhoto(f);
    setPreview(f ? URL.createObjectURL(f) : null);
  };
  const submit = async () => {
    setBusy(true);
    try {
      const r = await vpApi<{ pass: PassView }>("/api/college/visitor-passes", "POST", {
        visitor: visitorBody(visitor), host: someoneElse ? host : undefined, validFrom, validTo: validTo || validFrom, fromTime, toTime,
      });
      // The photo goes once the pass exists; a failed upload never undoes the pass (the gate can take one).
      let photoFailed = false;
      if (photo) {
        const fd = new FormData();
        fd.append("file", photo);
        const up = await fetch(`/api/college/visitor-passes/${encodeURIComponent(r.pass.id)}/photo`, { method: "POST", body: fd }).catch(() => null);
        photoFailed = !up?.ok;
      }
      toast({ title: r.pass.status === "PENDING" ? "Pass requested. It is waiting for approval." : "Pass issued. Share it with your visitor." });
      if (photoFailed) toast({ variant: "destructive", title: "Unable to add the photo. The gate can take it when the visitor arrives." });
      setVisitor(emptyVisitor);
      pickPhoto(null);
      await qc.invalidateQueries({ queryKey: ["visitor-passes"] });
      onDone();
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  return (
    <Card><CardContent className="space-y-4 p-4">
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => fileRef.current?.click()} aria-label="Add the visitor's photo"
          className="grid h-20 w-16 shrink-0 place-items-center overflow-hidden rounded-md border border-dashed bg-muted/40 text-muted-foreground hover:bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {preview ? <img src={preview} alt="Visitor" className="h-full w-full object-cover" /> : <Camera className="h-6 w-6" />}
        </button>
        <div className="min-w-0 text-sm">
          <p className="font-medium">Visitor Photo (Optional)</p>
          <p className="text-xs text-muted-foreground">Helps the gate recognise the visitor. JPEG, PNG or WebP, up to 3 MB.</p>
          {photo && <button type="button" className="mt-1 inline-flex items-center gap-1 text-xs text-destructive" onClick={() => pickPhoto(null)}><X className="h-3 w-3" />Remove</button>}
        </div>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { pickPhoto(e.target.files?.[0] ?? null); e.target.value = ""; }} />
      </div>
      <VisitorFields value={visitor} onChange={setVisitor} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="space-y-1.5"><Label htmlFor="vp-from">Visit Date</Label><Input id="vp-from" type="date" value={validFrom} max={validTo || undefined} onChange={(e) => setValidFrom(e.target.value)} /></div>
        {maxDays > 1 && <div className="space-y-1.5"><Label htmlFor="vp-to">Last Date (Optional)</Label><Input id="vp-to" type="date" value={validTo} min={validFrom || undefined} onChange={(e) => setValidTo(e.target.value)} /></div>}
        <div className="space-y-1.5"><Label htmlFor="vp-ft">From Time</Label><Input id="vp-ft" type="time" value={fromTime} onChange={(e) => setFromTime(e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="vp-tt">To Time</Label><Input id="vp-tt" type="time" value={toTime} onChange={(e) => setToTime(e.target.value)} /></div>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={someoneElse} onChange={(e) => { setSomeoneElse(e.target.checked); setHost(null); }} />The visitor is meeting someone else</label>
      {someoneElse && <HostPicker value={host} onChange={setHost} />}
      <p className="text-xs text-muted-foreground">{approvalLabel === "No Approval" ? "Your pass is issued at once." : `Your pass goes to the ${approvalLabel} for approval.`} The visitor gets the pass link on WhatsApp once it is issued.</p>
      <p className="flex items-start gap-2 rounded-md border p-3 text-sm">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        Staff members initiating a visitor request are accountable for the visitor&apos;s purpose, conduct and adherence to institutional rules within the campus.
      </p>
      <Button onClick={submit} disabled={busy || (someoneElse && !host)}>{approvalLabel === "No Approval" ? "Issue Pass" : "Request Pass"}</Button>
    </CardContent></Card>
  );
}

interface ScanResult { ok: boolean; verdict: string; message: string; step: string | null; pass: PassView | null }

function MeetTab({ collegeName }: { collegeName?: string }) {
  const qc = useQueryClient();
  const [raw, setRaw] = useState("");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [busy, setBusy] = useState(false);
  const check = async (r: string) => {
    setBusy(true);
    try { setRaw(r); setResult(await vpApi<ScanResult>("/api/college/visitor-passes/scan", "POST", { raw: r, check: true })); }
    catch (e) { setResult(null); toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const met = async () => {
    setBusy(true);
    try {
      const r = await vpApi<ScanResult>("/api/college/visitor-passes/scan", "POST", { raw, step: "MET" });
      toast({ title: r.message }); setResult(null);
      await qc.invalidateQueries({ queryKey: ["visitor-passes"] });
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <Card><CardContent className="space-y-3 p-4">
        <p className="text-sm font-medium">Scan Your Visitor&apos;s Pass</p>
        <QrScanner onRead={check} disabled={busy} />
        {result && (
          <div className={cn("rounded-md border p-3 text-sm", result.ok ? "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30" : "border-red-300 bg-red-50 dark:bg-red-950/30")}>
            <p className="font-medium">{result.ok ? `${result.pass?.visitor.name} - ${result.pass?.visitor.purpose}` : result.message}</p>
            {result.pass && <p className="text-xs text-muted-foreground">{windowText(result.pass)} · {result.pass.hostLabel}</p>}
            {result.ok && result.step === "MET" && <Button className="mt-2" size="sm" onClick={met} disabled={busy}>Mark Met</Button>}
          </div>
        )}
      </CardContent></Card>
      <div className="flex items-center gap-2"><p className="text-sm font-medium">Visitors Coming to Meet You</p><Tag tone="info">Today and upcoming</Tag></div>
      <PassList view="meet" collegeName={collegeName} empty="No visitor is coming to meet you." />
    </div>
  );
}
