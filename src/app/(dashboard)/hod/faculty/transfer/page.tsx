"use client";

import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";

interface Row { id: string; facultyName: string; fromDepartment: string; toDepartment: string; reason: string; summary: string[]; status: string; requestedByName: string; requestedAt: number; stuck?: boolean; decisionNote?: string; notMoved?: string[] }
interface Lists { faculty: { id: string; name: string; department: string }[]; departments: { id: string; name: string }[]; sent: Row[]; received: Row[] }
interface Item { id: string; label: string; blocked?: string }
interface Work { assignments: Item[]; counselees: Item[]; colleagues: { id: string; name: string; department: string; hasLogin: boolean }[] }

const URL_BASE = "/api/college/faculty/transfer-requests";
const STATUS: Record<string, string> = { PENDING: "Waiting", PROCESSING: "Processing", ACCEPTED: "Accepted", REJECTED: "Rejected", CANCELLED: "Cancelled" };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Unable to complete the request. Try again.");
  return data as T;
}
const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request. Try again.", variant: "destructive" });

export default function HodTransferPage() {
  const [lists, setLists] = useState<Lists | null>(null);
  const [facultyId, setFacultyId] = useState("");
  const [toId, setToId] = useState("");
  const [reason, setReason] = useState("");
  const [work, setWork] = useState<Work | null>(null);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [counselees, setCounselees] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { call<Lists>(URL_BASE).then(setLists).catch(fail); }, []);
  useEffect(load, [load]);

  const pickFaculty = (id: string) => {
    setFacultyId(id);
    setWork(null);
    setAssignments({});
    setCounselees({});
    if (id) call<Work>(`${URL_BASE}?facultyId=${encodeURIComponent(id)}`).then(setWork).catch(fail);
  };

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      toast({ title: await fn() });
    } catch (e) {
      fail(e);
    } finally {
      load();
      setBusy(false);
    }
  };

  const send = () => run(async () => {
    await call(URL_BASE, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ facultyId, toDepartmentId: toId, reason, handover: { assignments, counselees } }) });
    pickFaculty("");
    setToId("");
    setReason("");
    return "Transfer request sent.";
  });

  const decide = (id: string, action: "accept" | "reject" | "cancel") => run(async () => {
    const r = await call<{ notMoved?: string[] }>(`${URL_BASE}/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
    if (r.notMoved?.length) return `Transfer accepted. Not handed over: ${r.notMoved.join(" ")}`;
    return action === "accept" ? "Transfer accepted." : action === "reject" ? "Transfer rejected." : "Transfer request cancelled.";
  });

  const person = lists?.faculty.find((f) => f.id === facultyId);

  const handover = (title: string, items: Item[], chosen: Record<string, string>, set: (v: Record<string, string>) => void, needsLogin: boolean) => items.length > 0 && (
    <div className="space-y-2">
      <p className="text-sm font-medium">{title}</p>
      {items.map((i) => (
        <div key={i.id} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,18rem)] sm:items-center">
          <div className="text-sm">
            {i.label}
            {i.blocked && <p className="text-xs text-destructive">{i.blocked}</p>}
          </div>
          <PersonSearchSelect value={chosen[i.id] || "KEEP"} disabled={!!i.blocked} placeholder="Select a person"
            leading={[{ value: "KEEP", label: `Keep with ${person?.name ?? "them"}` }]}
            options={(work?.colleagues ?? []).filter((c) => !needsLogin || c.hasLogin).map((c) => ({ value: c.id, label: c.name, hint: c.department }))}
            onValueChange={(v) => set({ ...chosen, [i.id]: v === "KEEP" ? "" : v })} />
        </div>
      ))}
    </div>
  );

  const list = (title: string, rows: Row[], incoming: boolean) => (
    <Card>
      <CardContent className="space-y-3 p-4">
        <h2 className="font-semibold">{title}</h2>
        {rows.length === 0 && <p className="text-sm text-muted-foreground">No requests.</p>}
        {rows.map((r) => (
          <div key={r.id} className="space-y-1 rounded-md border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{r.facultyName}: {r.fromDepartment} → {r.toDepartment}</span>
              <span className="text-xs text-muted-foreground">{STATUS[r.status] ?? r.status} · {formatDate(new Date(r.requestedAt))}</span>
            </div>
            <p className="text-muted-foreground">{r.reason} (sent by {r.requestedByName})</p>
            {r.summary.map((s) => <p key={s} className="text-xs">{s}</p>)}
            {r.decisionNote && <p className="text-xs">{r.decisionNote}</p>}
            {r.notMoved?.map((s) => <p key={s} className="text-xs text-destructive">Not handed over - {s}</p>)}
            {incoming && r.stuck && (
              <div className="space-y-1 pt-1">
                <p className="text-xs text-destructive">Unable to finish this transfer. Accept it again to complete it.</p>
                <Button size="sm" disabled={busy} onClick={() => decide(r.id, "accept")}>Retry</Button>
              </div>
            )}
            {r.status === "PENDING" && (
              <div className="flex gap-2 pt-1">
                {incoming ? (
                  <>
                    <Button size="sm" disabled={busy} onClick={() => decide(r.id, "accept")}>Accept</Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => decide(r.id, "reject")}>Reject</Button>
                  </>
                ) : (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => decide(r.id, "cancel")}>Cancel Request</Button>
                )}
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-4">
      <PageHeader title="Faculty Transfer" description="Send a faculty member to another department. Nothing changes until that department's HOD accepts." />
      <Card>
        <CardContent className="space-y-4 p-4">
          <h2 className="font-semibold">New Request</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="faculty">Faculty</Label>
              <PersonSearchSelect value={facultyId} placeholder="Select a faculty member"
                options={(lists?.faculty ?? []).map((f) => ({ value: f.id, label: f.name, hint: f.department }))}
                onValueChange={(v) => { if (v) pickFaculty(v); }} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="to">Move To</Label>
              <Select value={toId} onValueChange={setToId}>
                <SelectTrigger id="to"><SelectValue placeholder="Select a department" /></SelectTrigger>
                <SelectContent>
                  {(lists?.departments ?? []).filter((d) => d.name !== person?.department).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          {facultyId && !work && <p className="text-sm text-muted-foreground">Loading their work...</p>}
          {work && (
            <>
              {handover("Teaching Assignments", work.assignments, assignments, setAssignments, false)}
              {handover("Counselees", work.counselees, counselees, setCounselees, true)}
              {work.assignments.length + work.counselees.length === 0 && <p className="text-sm text-muted-foreground">No teaching assignments or counselees to hand over.</p>}
              {Object.values(assignments).some(Boolean) && <p className="text-xs text-muted-foreground">A subject given to someone else shows its timetable, past attendance and marks under them.</p>}
            </>
          )}
          <div className="space-y-1">
            <Label htmlFor="reason">Reason</Label>
            <Textarea id="reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </div>
          <Button disabled={busy || !work || !toId || !reason.trim()} onClick={send}>Send Request</Button>
        </CardContent>
      </Card>
      {list("Received", lists?.received ?? [], true)}
      {list("Sent", lists?.sent ?? [], false)}
    </div>
  );
}
