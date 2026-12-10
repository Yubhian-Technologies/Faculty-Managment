"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, DoorOpen, LogIn, Users } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { CameraCaptureModal } from "@/components/shared/CameraCaptureModal";
import { Kpi, Tag } from "@/components/dashboard/DashboardParts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import { dmy, printPass, stateOf, vpApi, when, windowText, type PassView } from "./client";
import { emptyVisitor, HostPicker, VisitorFields, visitorBody, type HostValue, type VisitorValue } from "./Fields";
import { PassCard } from "./PassCard";
import { QrScanner } from "./QrScanner";
import { useVisitorContext } from "./useContext";

// The gate desk (Visitor Pass Admin, /visitor-desk): scan passes in / out, walk-ins, who is inside, the day's register.

/** The gate this desk is at - kept on the device. */
export function useGate() {
  const ctx = useVisitorContext();
  const [gate, setGateState] = useState("");
  useEffect(() => {
    const gates = ctx.data?.gates ?? [];
    if (!gates.length) return;
    let saved = "";
    try { saved = localStorage.getItem("vp-gate") ?? ""; } catch { /* private window */ }
    setGateState(gates.includes(saved) ? saved : gates[0]);
  }, [ctx.data?.gates]);
  const setGate = (g: string) => { setGateState(g); try { localStorage.setItem("vp-gate", g); } catch { /* ignore */ } };
  return { gate, setGate, gates: ctx.data?.gates ?? [], ctx };
}

function GatePicker({ gate, gates, setGate }: { gate: string; gates: string[]; setGate: (g: string) => void }) {
  if (gates.length <= 1) return gate ? <Tag tone="info">{gate}</Tag> : null;
  return (
    <select aria-label="Gate" className="h-9 rounded-md border bg-background px-2 text-sm" value={gate} onChange={(e) => setGate(e.target.value)}>
      {gates.map((g) => <option key={g} value={g}>{g}</option>)}
    </select>
  );
}

const minutesSince = (iso?: string | null) => (iso ? Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)) : 0);
const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
const istNow = () => new Date(Date.now() + 5.5 * 3600_000).toISOString();
const overstay = (p: PassView) => { const n = istNow(); const d = n.slice(0, 10), t = n.slice(11, 16); return d > p.validTo || (d === p.validTo && t > p.toTime); };

async function uploadPhoto(passId: string, collegeId: string, file: File) {
  const fd = new FormData();
  fd.append("file", file);
  const r = await fetch(`/api/college/visitor-passes/${passId}/photo?c=${encodeURIComponent(collegeId)}`, { method: "POST", body: fd });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || "Unable to save the photo.");
}

// ---------- home ----------

export function DeskHome() {
  const { gate, gates, setGate, ctx } = useGate();
  const inside = useQuery({ queryKey: ["visitor-passes", "inside"], queryFn: () => vpApi<{ passes: PassView[] }>("/api/college/visitor-passes?view=inside"), refetchInterval: 30_000 });
  const today = useQuery({ queryKey: ["visitor-passes", "today"], queryFn: () => vpApi<{ passes: PassView[] }>("/api/college/visitor-passes?view=today"), refetchInterval: 60_000 });
  const ins = inside.data?.passes ?? [];
  const tod = today.data?.passes ?? [];
  const expected = tod.filter((p) => p.status === "APPROVED" && p.movement === "NONE");
  return (
    <div className="space-y-5">
      <PageHeader title="Visitor Desk" description={ctx.data?.collegeName ? `${ctx.data.collegeName} - scan visitor passes, let in walk-ins, see who is inside.` : "Scan visitor passes, let in walk-ins, see who is inside."}
        actions={<GatePicker gate={gate} gates={gates} setGate={setGate} />} />
      <div className="grid grid-cols-2 gap-3">
        <Button asChild size="lg" className="h-14"><Link href="/visitor-desk/scan">Scan Pass</Link></Button>
        <Button asChild size="lg" variant="outline" className="h-14"><Link href="/visitor-desk/walk-in">New Walk-in</Link></Button>
      </div>
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon={Users} label="Inside Now" value={ins.length} loading={inside.isLoading} href="/visitor-desk/inside" />
        <Kpi icon={Clock} label="Not Met Host Yet" value={ins.filter((p) => p.movement === "ENTERED").length} loading={inside.isLoading} href="/visitor-desk/inside" />
        <Kpi icon={DoorOpen} tone={ins.some(overstay) ? "crit" : undefined} label="Past Their Time" value={ins.filter(overstay).length} loading={inside.isLoading} href="/visitor-desk/inside" />
        <Kpi icon={LogIn} label="Expected Today" value={expected.length} loading={today.isLoading} href="/visitor-desk/register" />
      </section>
      <Card><CardContent className="p-4">
        <p className="mb-2 text-sm font-medium">Expected Today</p>
        {expected.length === 0 ? <p className="text-sm text-muted-foreground">No pre-approved visitor is expected today.</p> : (
          <ul className="divide-y text-sm">
            {expected.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 break-words"><span className="font-medium">{p.visitor.name}</span> <span className="text-muted-foreground">to meet {p.hostLabel}{p.collegeName ? ` (${p.collegeName})` : ""}</span></span>
                <span className="text-xs text-muted-foreground">{p.fromTime} to {p.toTime}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent></Card>
    </div>
  );
}

// ---------- scan ----------

interface ScanResult { ok: boolean; verdict: string; message: string; step: "IN" | "MET" | "OUT" | null; pass: PassView | null }

export function DeskScan() {
  const { gate, gates, setGate, ctx } = useGate();
  const qc = useQueryClient();
  const [raw, setRaw] = useState("");
  const [res, setRes] = useState<ScanResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState("1");
  const [vehicle, setVehicle] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [camera, setCamera] = useState(false);
  const [metReason, setMetReason] = useState<string | null>(null);

  const check = async (r: string) => {
    setBusy(true); setPhoto(null); setMetReason(null);
    try {
      const x = await vpApi<ScanResult>("/api/college/visitor-passes/scan", "POST", { raw: r, check: true, gate });
      setRaw(r); setRes(x);
      if (x.pass) { setPeople(String(x.pass.visitor.people)); setVehicle(x.pass.visitor.vehicle ?? ""); }
    } catch (e) { setRes(null); toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const go = async (step: "IN" | "OUT" | "MET") => {
    if (!res?.pass) return;
    setBusy(true);
    try {
      const x = await vpApi<ScanResult>("/api/college/visitor-passes/scan", "POST", {
        raw, step, gate, ...(step === "IN" ? { people: Number(people) || 1, vehicle } : {}), ...(step === "MET" ? { override: metReason } : {}),
      });
      if (step === "IN" && photo) await uploadPhoto(res.pass.id, res.pass.collegeId, photo).catch((e) => toast({ variant: "destructive", title: (e as Error).message }));
      toast({ title: x.message });
      setRes(null); setRaw(""); setMetReason(null);
      await qc.invalidateQueries({ queryKey: ["visitor-passes"] });
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const p = res?.pass;
  return (
    <div className="space-y-5">
      <PageHeader title="Scan Pass" description="Scan the visitor's QR (or type the pass number). The app says whether to let them in or out." actions={<GatePicker gate={gate} gates={gates} setGate={setGate} />} />
      <Card><CardContent className="p-4"><QrScanner onRead={check} disabled={busy} autoStart /></CardContent></Card>
      {res && (
        <Card className={cn(res.ok ? "border-emerald-400" : "border-red-400")}><CardContent className="space-y-3 p-4">
          <div className={cn("rounded-md px-3 py-2 text-base font-semibold", res.ok ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300")}>
            {res.ok ? (res.step === "IN" ? "Valid - Let In" : res.step === "OUT" ? "Let Out" : "Mark Met") : res.message}
          </div>
          {p && (
            <>
              <div className="flex flex-wrap items-start gap-3">
                {p.hasPhoto && <img src={`/api/college/visitor-passes/${p.id}/photo?c=${encodeURIComponent(p.collegeId)}`} alt="" className="h-20 w-20 rounded-md object-cover" />}
                <div className="min-w-0 text-sm">
                  <p className="text-base font-semibold break-words">{p.visitor.name}</p>
                  <p className="break-words">To meet <span className="font-medium">{p.hostLabel}</span> - {p.visitor.purpose}</p>
                  <p className="text-muted-foreground">{windowText(p)} · {p.passNumber}</p>
                  {p.collegeName && <p className="text-muted-foreground">{p.collegeName}</p>}
                  <p className="text-muted-foreground">{stateOf(p).text}{p.scans.in ? ` · entered ${when(p.scans.in.at)}` : ""}</p>
                </div>
              </div>
              {res.ok && res.step === "IN" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5"><Label htmlFor="d-people">Number of People</Label><Input id="d-people" type="number" min={1} max={50} value={people} onChange={(e) => setPeople(e.target.value)} /></div>
                    <div className="space-y-1.5"><Label htmlFor="d-vehicle">Vehicle No</Label><Input id="d-vehicle" value={vehicle} onChange={(e) => setVehicle(e.target.value)} maxLength={20} /></div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="outline" onClick={() => setCamera(true)}>{photo ? "Retake Photo" : "Take Photo"}</Button>
                    {photo && <span className="text-xs text-muted-foreground">Photo ready.</span>}
                  </div>
                  <Button size="lg" className="w-full" disabled={busy || !gate} onClick={() => go("IN")}>Let In</Button>
                </div>
              )}
              {res.ok && res.step === "OUT" && (
                <div className="space-y-2">
                  {p.movement === "ENTERED" && <p className="text-xs text-amber-700 dark:text-amber-300">The host hasn&apos;t scanned this pass yet.</p>}
                  <div className="flex flex-wrap gap-2">
                    <Button size="lg" className="flex-1" disabled={busy || !gate} onClick={() => go("OUT")}>Let Out</Button>
                    {p.movement === "ENTERED" && <Button size="lg" variant="outline" onClick={() => setMetReason("")}>Mark Met for Host</Button>}
                  </div>
                </div>
              )}
              {metReason !== null && (
                <div className="space-y-2 rounded-md border p-3">
                  <Label htmlFor="d-met">Why couldn&apos;t the host scan?</Label>
                  <Textarea id="d-met" value={metReason} onChange={(e) => setMetReason(e.target.value)} maxLength={300} placeholder="For example: host's phone not working; visitor met them at the office." />
                  <Button disabled={busy || metReason.trim().length < 3} onClick={() => go("MET")}>Mark Met</Button>
                </div>
              )}
            </>
          )}
        </CardContent></Card>
      )}
      <CameraCaptureModal isOpen={camera} onClose={() => setCamera(false)} title="Visitor Photo" description="Take the visitor's photo at the gate." onCapture={(f) => { setPhoto(f); setCamera(false); }} />
      {!ctx.data?.isDesk && ctx.data && <p className="text-sm text-muted-foreground">Only the Visitor Pass Admin can let visitors in and out.</p>}
    </div>
  );
}

// ---------- walk-in ----------

export function DeskWalkIn() {
  const { gate, gates, setGate, ctx } = useGate();
  const qc = useQueryClient();
  const [visitor, setVisitor] = useState<VisitorValue>(emptyVisitor);
  const [host, setHost] = useState<HostValue>(null);
  const [toTime, setToTime] = useState("17:00");
  const [photo, setPhoto] = useState<File | null>(null);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<PassView | null>(null);
  const colleges = ctx.data?.colleges ?? [];
  const [collegeId, setCollegeId] = useState("");
  const college = colleges.some((c) => c.id === collegeId) ? collegeId : colleges.length === 1 ? colleges[0].id : "";
  const submit = async () => {
    setBusy(true);
    try {
      const r = await vpApi<{ pass: PassView }>("/api/college/visitor-passes/walk-in", "POST", { visitor: visitorBody(visitor), host, toTime, gate, collegeId: college });
      if (photo) await uploadPhoto(r.pass.id, r.pass.collegeId, photo).catch((e) => toast({ variant: "destructive", title: (e as Error).message }));
      toast({ title: `Pass ${r.pass.passNumber} issued. ${r.pass.hostLabel} has been told.` });
      setDone(r.pass); setVisitor(emptyVisitor); setHost(null); setPhoto(null);
      await qc.invalidateQueries({ queryKey: ["visitor-passes"] });
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-5">
      <PageHeader title="New Walk-in" description="A visitor without a pass: note who they are, where they are going, and let them in. Their host is told at once." actions={<GatePicker gate={gate} gates={gates} setGate={setGate} />} />
      {done && (
        <div className="space-y-2">
          <PassCard pass={done} showCollege />
          <div className="flex gap-2"><Button variant="outline" onClick={() => printPass(done, done.collegeName)}>Print Pass</Button><Button variant="outline" onClick={() => setDone(null)}>Next Visitor</Button></div>
        </div>
      )}
      {!done && (
        <Card><CardContent className="space-y-4 p-4">
          {colleges.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="w-college">College</Label>
              <select id="w-college" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={college} onChange={(e) => { setCollegeId(e.target.value); setHost(null); }}>
                <option value="">Select the college the visitor is going to</option>
                {colleges.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
          <VisitorFields value={visitor} onChange={setVisitor} />
          {college && <div className="space-y-1.5"><Label>Going To</Label><HostPicker key={college} value={host} onChange={setHost} collegeId={college} /></div>}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor="w-to">Valid Until</Label><Input id="w-to" type="time" value={toTime} onChange={(e) => setToTime(e.target.value)} /></div>
            <div className="flex items-end gap-2"><Button type="button" variant="outline" onClick={() => setCamera(true)}>{photo ? "Retake Photo" : "Take Photo"}</Button></div>
          </div>
          <Button size="lg" className="w-full" onClick={submit} disabled={busy || !host || !gate || !college}>Issue Pass and Let In</Button>
        </CardContent></Card>
      )}
      <CameraCaptureModal isOpen={camera} onClose={() => setCamera(false)} title="Visitor Photo" description="Take the visitor's photo at the gate." onCapture={(f) => { setPhoto(f); setCamera(false); }} />
    </div>
  );
}

// ---------- inside now ----------

export function DeskInside() {
  const { gate, gates, setGate, ctx } = useGate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["visitor-passes", "inside"], queryFn: () => vpApi<{ passes: PassView[] }>("/api/college/visitor-passes?view=inside"), refetchInterval: 30_000 });
  const [busy, setBusy] = useState("");
  const out = async (p: PassView) => {
    if (!p.code) return;
    setBusy(p.id);
    try { const r = await vpApi<{ message: string }>("/api/college/visitor-passes/scan", "POST", { raw: p.code, step: "OUT", gate }); toast({ title: r.message }); await qc.invalidateQueries({ queryKey: ["visitor-passes"] }); }
    catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(""); }
  };
  const list = q.data?.passes ?? [];
  return (
    <div className="space-y-5">
      <PageHeader title="Inside Now" description="Visitors who entered and haven't left. Past their time is shown in red." actions={<GatePicker gate={gate} gates={gates} setGate={setGate} />} />
      {q.isLoading ? <div className="h-32 animate-pulse rounded-lg bg-muted" /> : list.length === 0 ? <p className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">Nobody is inside.</p> : (
        <ul className="space-y-2">
          {list.map((p) => (
            <li key={p.id} className={cn("rounded-lg border bg-card p-3", overstay(p) && "border-red-300")}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 text-sm">
                  <p className="font-semibold break-words">{p.visitor.name}{p.visitor.people > 1 ? ` +${p.visitor.people - 1}` : ""}</p>
                  <p className="break-words text-muted-foreground">To meet {p.hostLabel}{p.collegeName ? ` (${p.collegeName})` : ""} · {p.visitor.purpose}</p>
                  <p className="text-xs text-muted-foreground">Inside {dur(minutesSince(p.scans.in?.at))} · until {p.toTime}{p.validTo !== p.validFrom ? ` on ${dmy(p.validTo)}` : ""}{p.visitor.vehicle ? ` · ${p.visitor.vehicle}` : ""}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Tag tone={p.movement === "MET" ? "good" : "warn"}>{p.movement === "MET" ? "Met Host" : "Not Met Yet"}</Tag>
                  {overstay(p) && <Tag tone="crit">Past Time</Tag>}
                  {ctx.data?.isDesk && <Button size="sm" variant="outline" disabled={busy === p.id || !gate} onClick={() => out(p)}>Let Out</Button>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- register ----------

export function DeskRegister() {
  const [date, setDate] = useState(() => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10));
  const q = useQuery({ queryKey: ["visitor-passes", "register", date], queryFn: () => vpApi<{ passes: PassView[] }>(`/api/college/visitor-passes?view=register&date=${date}`) });
  const list = q.data?.passes ?? [];
  const csv = () => {
    const rows = [["Pass No", "College", "Visitor", "People", "Mobile", "Purpose", "Meeting", "Kind", "Status", "Entered", "Gate In", "Met", "Left", "Vehicle"],
      ...list.map((p) => [p.passNumber ?? "", p.collegeName, p.visitor.name, String(p.visitor.people), p.visitor.mobile, p.visitor.purpose, p.hostLabel, p.kind === "WALK_IN" ? "Walk-in" : "Staff", stateOf(p).text,
        when(p.scans.in?.at), p.scans.in?.gate ?? "", when(p.scans.met?.at), when(p.scans.out?.at), p.visitor.vehicle ?? ""])];
    const text = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = `visitor-register-${dmy(date).replace(/\//g, "-")}.csv`; a.click();
  };
  return (
    <div className="space-y-5">
      <PageHeader title="Visitor Register" description="Every visitor pass for a day: who came, who they met, when they left." actions={<Button variant="outline" onClick={csv} disabled={!list.length}>Export CSV</Button>} />
      <div className="max-w-xs space-y-1.5"><Label htmlFor="r-date">Date</Label><Input id="r-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      {q.isLoading ? <div className="h-32 animate-pulse rounded-lg bg-muted" /> : q.isError ? <p className="text-sm text-destructive">{(q.error as Error).message}</p> : list.length === 0 ? <p className="text-sm text-muted-foreground">No visitor pass for this day.</p> : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr>{["Pass No", "Visitor", "Meeting", "Status", "In", "Met", "Out"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y">
              {list.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2 font-mono text-xs">{p.passNumber ?? "-"}</td>
                  <td className="px-3 py-2"><span className="font-medium">{p.visitor.name}</span>{p.kind === "WALK_IN" && <span className="ml-1 text-xs text-muted-foreground">(walk-in)</span>}<span className="block text-xs text-muted-foreground">{p.visitor.purpose}</span></td>
                  <td className="px-3 py-2">{p.hostLabel}{p.collegeName && <span className="block text-xs text-muted-foreground">{p.collegeName}</span>}</td>
                  <td className="px-3 py-2"><Tag tone={stateOf(p).tone}>{stateOf(p).text}</Tag></td>
                  <td className="px-3 py-2 text-xs">{p.scans.in ? `${when(p.scans.in.at).slice(-8)}${p.scans.in.gate ? ` · ${p.scans.in.gate}` : ""}` : "-"}</td>
                  <td className="px-3 py-2 text-xs">{p.scans.met ? when(p.scans.met.at).slice(-8) : "-"}</td>
                  <td className="px-3 py-2 text-xs">{p.scans.out ? when(p.scans.out.at).slice(-8) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
