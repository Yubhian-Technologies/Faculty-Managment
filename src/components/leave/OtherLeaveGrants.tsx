"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { useToast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { todayISODate } from "@/lib/leave/dayCounter";
import { OTHER_LEAVE_CATEGORY_LABELS, OTHER_LEAVE_CATEGORY_ORDER } from "@/types/leave";

interface Person { uid: string; name: string; department: string }
interface Grant { id: string; name: string; label: string; fromDate: string; toDate: string; enabledByName: string; state: "AVAILABLE" | "USED" | "WITHDRAWN" | "ENDED" }

const STATE_LABELS: Record<Grant["state"], string> = { AVAILABLE: "Enabled", USED: "Applied", WITHDRAWN: "Withdrawn", ENDED: "Ended" };

/** HOD / Principal / VP: enable an "Other" leave type for a person. Shows nothing where the college has it off. */
export function OtherLeaveGrants() {
  const { toast } = useToast();
  const [data, setData] = useState<{ enabled: boolean; people: Person[]; grants: Grant[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [uid, setUid] = useState("");
  const [category, setCategory] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/leave/other-grants");
      const d = (await res.json()) as { enabled?: boolean; people?: Person[]; grants?: Grant[] };
      setData(res.ok ? { enabled: d.enabled === true, people: d.people ?? [], grants: d.grants ?? [] } : null);
    } catch {
      setData(null);
    }
  }, []);
  useEffect(() => { void (async () => { await load(); })(); }, [load]);

  async function send(url: string, init: RequestInit, done: string, key: string) {
    setBusy(key);
    try {
      const res = await fetch(url, init);
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to save.");
      toast({ variant: "success", title: done });
      await load();
      return true;
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save." });
      return false;
    } finally {
      setBusy("");
    }
  }

  async function enable() {
    if (!uid || !category || !fromDate || !toDate) {
      toast({ variant: "destructive", title: "Select the person, leave type and both dates." });
      return;
    }
    const ok = await send("/api/leave/other-grants", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uid, category, fromDate, toDate, note }),
    }, "Leave type enabled.", "new");
    if (ok) { setUid(""); setCategory(""); setFromDate(""); setToDate(""); setNote(""); }
  }

  if (!data?.enabled) return null;

  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Enable Other Leave</h2>
            <p className="text-sm text-muted-foreground">Maternity, sabbatical and other such leave can be applied for only after you enable it for the person.</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)} aria-expanded={open}>{open ? "Hide" : "Open"}</Button>
        </div>

        {open && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <Label>Person</Label>
                <PersonSearchSelect value={uid} placeholder="Select a person" onValueChange={setUid}
                  options={data.people.map((p) => ({ value: p.uid, label: p.name, hint: p.department || undefined }))} />
              </div>
              <div className="space-y-1.5">
                <Label>Leave Type</Label>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger><SelectValue placeholder="Select leave type" /></SelectTrigger>
                  <SelectContent>
                    {OTHER_LEAVE_CATEGORY_ORDER.map((c) => <SelectItem key={c} value={c}>{OTHER_LEAVE_CATEGORY_LABELS[c]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>From Date</Label>
                <Input type="date" value={fromDate} min={todayISODate()} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>To Date</Label>
                <Input type="date" value={toDate} min={fromDate || todayISODate()} onChange={(e) => setToDate(e.target.value)} />
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-60 flex-1 space-y-1.5">
                <Label htmlFor="grant-note">Note (optional)</Label>
                <Input id="grant-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
              </div>
              <Button onClick={enable} loading={busy === "new"}>Enable</Button>
            </div>

            {data.grants.length > 0 && (
              <ul className="divide-y border-t text-sm">
                {data.grants.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="font-medium">{g.name} · {g.label}</p>
                      <p className="text-xs text-muted-foreground">{dmy(g.fromDate)} - {dmy(g.toDate)} · Enabled by {g.enabledByName}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">{STATE_LABELS[g.state]}</Badge>
                      {g.state === "AVAILABLE" && (
                        <Button size="sm" variant="outline" loading={busy === g.id}
                          onClick={() => void send(`/api/leave/other-grants/${g.id}`, { method: "DELETE" }, "Leave type withdrawn.", g.id)}>Withdraw</Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
