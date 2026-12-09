"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tag } from "@/components/dashboard/DashboardParts";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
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
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button key={t} type="button" onClick={() => go(t)}
            className={cn("rounded-full border px-3.5 py-1.5 text-sm font-medium", shown === t ? "border-foreground bg-foreground text-background" : "bg-card hover:border-primary")}>
            {TAB_LABEL[t]}{t === "approvals" && pending > 0 ? ` (${pending})` : ""}
          </button>
        ))}
      </div>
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
  if (!list.length) return <p className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{empty}</p>;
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
  const submit = async () => {
    setBusy(true);
    try {
      const r = await vpApi<{ pass: PassView }>("/api/college/visitor-passes", "POST", {
        visitor: visitorBody(visitor), host: someoneElse ? host : undefined, validFrom, validTo: validTo || validFrom, fromTime, toTime,
      });
      toast({ title: r.pass.status === "PENDING" ? "Pass requested. It is waiting for approval." : "Pass issued. Share it with your visitor." });
      setVisitor(emptyVisitor);
      await qc.invalidateQueries({ queryKey: ["visitor-passes"] });
      onDone();
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  return (
    <Card><CardContent className="space-y-4 p-4">
      <VisitorFields value={visitor} onChange={setVisitor} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="space-y-1.5"><Label htmlFor="vp-from">Visit Date</Label><Input id="vp-from" type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} /></div>
        {maxDays > 1 && <div className="space-y-1.5"><Label htmlFor="vp-to">Last Date (Optional)</Label><Input id="vp-to" type="date" value={validTo} onChange={(e) => setValidTo(e.target.value)} /></div>}
        <div className="space-y-1.5"><Label htmlFor="vp-ft">From Time</Label><Input id="vp-ft" type="time" value={fromTime} onChange={(e) => setFromTime(e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="vp-tt">To Time</Label><Input id="vp-tt" type="time" value={toTime} onChange={(e) => setToTime(e.target.value)} /></div>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={someoneElse} onChange={(e) => { setSomeoneElse(e.target.checked); setHost(null); }} />The visitor is meeting someone else</label>
      {someoneElse && <HostPicker value={host} onChange={setHost} />}
      <p className="text-xs text-muted-foreground">{approvalLabel === "No Approval" ? "Your pass is issued at once." : `Your pass goes to the ${approvalLabel} for approval.`} The visitor gets the pass link on WhatsApp once it is issued.</p>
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
