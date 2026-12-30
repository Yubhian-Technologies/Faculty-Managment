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

interface Row { id: string; staffName: string; fromDepartment: string; toDepartment: string; reason: string; status: string; requestedByName: string; requestedAt: number; stuck?: boolean; decisionNote?: string }
interface Lists { staff: { id: string; name: string; department: string }[]; departments: { id: string; name: string }[]; sent: Row[]; received: Row[] }

// HOD > Supporting Staff > Staff Transfer (api/college/supporting-staff/transfer-requests): send a Department staff member to
// another department; nothing changes until that department's HOD accepts. Same flow as the Faculty Transfer page.
const URL_BASE = "/api/college/supporting-staff/transfer-requests";
const STATUS: Record<string, string> = { PENDING: "Waiting", PROCESSING: "Processing", ACCEPTED: "Accepted", REJECTED: "Rejected", CANCELLED: "Cancelled" };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Unable to complete the request. Try again.");
  return data as T;
}
const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request. Try again.", variant: "destructive" });

export default function HodStaffTransferPage() {
  const [lists, setLists] = useState<Lists | null>(null);
  const [staffId, setStaffId] = useState("");
  const [toId, setToId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { call<Lists>(URL_BASE).then(setLists).catch(fail); }, []);
  useEffect(load, [load]);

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
    await call(URL_BASE, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ staffId, toDepartmentId: toId, reason }) });
    setStaffId("");
    setToId("");
    setReason("");
    return "Transfer request sent.";
  });

  const decide = (id: string, action: "accept" | "reject" | "cancel") => run(async () => {
    await call(`${URL_BASE}/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
    return action === "accept" ? "Transfer accepted." : action === "reject" ? "Transfer rejected." : "Transfer request cancelled.";
  });

  const person = lists?.staff.find((s) => s.id === staffId);

  const list = (title: string, rows: Row[], incoming: boolean) => (
    <Card>
      <CardContent className="space-y-3 p-4">
        <h2 className="font-semibold">{title}</h2>
        {rows.length === 0 && <p className="text-sm text-muted-foreground">No requests.</p>}
        {rows.map((r) => (
          <div key={r.id} className="space-y-1 rounded-md border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{r.staffName}: {r.fromDepartment} → {r.toDepartment}</span>
              <span className="text-xs text-muted-foreground">{STATUS[r.status] ?? r.status} · {formatDate(new Date(r.requestedAt))}</span>
            </div>
            <p className="text-muted-foreground">{r.reason} (sent by {r.requestedByName})</p>
            {r.decisionNote && <p className="text-xs">{r.decisionNote}</p>}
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
      <PageHeader title="Staff Transfer" description="Send a supporting staff member to another department. Nothing changes until that department's HOD accepts." />
      <Card>
        <CardContent className="space-y-4 p-4">
          <h2 className="font-semibold">New Request</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="staff">Staff Member</Label>
              <PersonSearchSelect value={staffId} placeholder="Select a staff member"
                options={(lists?.staff ?? []).map((s) => ({ value: s.id, label: s.name, hint: s.department }))}
                onValueChange={(v) => { if (v) setStaffId(v); }} />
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
          <div className="space-y-1">
            <Label htmlFor="reason">Reason</Label>
            <Textarea id="reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </div>
          <Button disabled={busy || !staffId || !toId || !reason.trim()} onClick={send}>Send Request</Button>
        </CardContent>
      </Card>
      {list("Received", lists?.received ?? [], true)}
      {list("Sent", lists?.sent ?? [], false)}
    </div>
  );
}
