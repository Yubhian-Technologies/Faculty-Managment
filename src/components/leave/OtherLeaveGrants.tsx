"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { CalendarPlus } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { useToast } from "@/hooks/useToast";
import { OTHER_LEAVE_CATEGORY_LABELS, OTHER_LEAVE_CATEGORY_ORDER } from "@/types/leave";

interface Person { uid: string; name: string; department: string }
interface Grant { id: string; name: string; label: string; enabledByName: string; state: "AVAILABLE" | "USED" | "WITHDRAWN" }

const STATE_LABELS: Record<Grant["state"], string> = { AVAILABLE: "Enabled", USED: "Applied", WITHDRAWN: "Withdrawn" };

/** HOD / Principal / VP: enable an "Other" leave type for a person. Shows nothing where the college has it off. */
export function OtherLeaveGrants() {
  const { toast } = useToast();
  const [data, setData] = useState<{ enabled: boolean; people: Person[]; grants: Grant[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [uid, setUid] = useState("");
  const [category, setCategory] = useState("");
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
    if (!uid || !category) {
      toast({ variant: "destructive", title: "Select the person and leave type." });
      return;
    }
    const ok = await send("/api/leave/other-grants", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uid, category, note }),
    }, "Leave type enabled.", "new");
    if (ok) { setUid(""); setCategory(""); setNote(""); }
  }

  if (!data?.enabled) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="min-h-10 w-full sm:w-auto">
          <CalendarPlus className="size-4" /> Enable Other Leave
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Enable Other Leave</DialogTitle>
          <DialogDescription>Maternity, sabbatical and similar leave. The person can apply only after you enable it, and chooses the dates.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Person</Label>
            <PersonSearchSelect value={uid} placeholder="Select a person" onValueChange={setUid}
              options={data.people.map((p) => ({ value: p.uid, label: p.name, hint: p.department || undefined }))} />
          </div>
          <div className="space-y-2">
            <Label>Leave Type</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger><SelectValue placeholder="Select leave type" /></SelectTrigger>
              <SelectContent>
                {OTHER_LEAVE_CATEGORY_ORDER.map((c) => <SelectItem key={c} value={c}>{OTHER_LEAVE_CATEGORY_LABELS[c]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="grant-note">Note (optional)</Label>
            <Input id="grant-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="flex justify-end">
            <Button className="w-full sm:w-auto" onClick={enable} loading={busy === "new"}>Enable</Button>
          </div>

          {data.grants.length > 0 && (
            <div className="border-t pt-4">
              <h3 className="text-base font-medium">Already Enabled</h3>
              <ul className="divide-y text-sm">
                {data.grants.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="font-medium">{g.name} · {g.label}</p>
                      <p className="text-xs text-muted-foreground">Enabled by {g.enabledByName}</p>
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
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
