"use client";

import { Card } from "@/components/ui/card";
import { CountedSection } from "@/components/shared/CountedSection";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/shared/Avatar";
import { Badge } from "@/components/ui/badge";
import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { useToast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";

interface Leave { requestId: string; employeeName: string; department: string; fromDate: string; toDate: string; status: string }
interface Row { assignmentId: string; label: string; toFacultyId: string; toFacultyName: string; status: "NONE" | "PLANNED" | "APPLIED" | "HANDED_BACK" | "CANCELLED"; blocked?: string }
interface Plan { rows: Row[]; colleagues: { id: string; name: string; department: string }[] }

const ROW_LABELS: Record<Row["status"], string> = {
  NONE: "Not chosen", PLANNED: "With Timetable Incharge", APPLIED: "Replaced", HANDED_BACK: "Handed Back", CANCELLED: "Not chosen",
};

/** HOD: for each leave over 15 days, who takes each of the person's subjects. Shows nothing when there is none. */
export function LongLeaveReplacements({ reloadKey = 0 }: { reloadKey?: number }) {
  const { toast } = useToast();
  const [leaves, setLeaves] = useState<Leave[]>([]);
  const [openId, setOpenId] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/leave/long-leave")
      .then((r) => r.json() as Promise<{ leaves?: Leave[] }>)
      .then((d) => setLeaves(d.leaves ?? []))
      .catch(() => setLeaves([]));
  }, [reloadKey]);

  const loadPlan = useCallback(async (requestId: string) => {
    setPlan(null);
    setPicks({});
    try {
      const res = await fetch(`/api/leave/long-leave/${requestId}`);
      const d = (await res.json()) as Plan & { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to load the subjects.");
      setPlan(d);
      setPicks(Object.fromEntries(d.rows.map((r) => [r.assignmentId, r.toFacultyId])));
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to load the subjects." });
      setOpenId("");
    }
  }, [toast]);

  function toggle(requestId: string) {
    if (openId === requestId) { setOpenId(""); return; }
    setOpenId(requestId);
    void loadPlan(requestId);
  }

  async function save() {
    if (!plan) return;
    const changed = plan.rows.filter((r) => (picks[r.assignmentId] ?? "") !== r.toFacultyId)
      .map((r) => ({ assignmentId: r.assignmentId, toFacultyId: picks[r.assignmentId] ?? "" }));
    if (!changed.length) { toast({ title: "Nothing to save." }); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/leave/long-leave/${openId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ picks: changed }) });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to save the replacement.");
      toast({ variant: "success", title: "Replacement saved." });
      await loadPlan(openId);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save the replacement." });
    } finally {
      setBusy(false);
    }
  }

  if (!leaves.length) return null;

  return (
    <CountedSection title="Long Leave Replacements" count={leaves.length} description="Leave over 15 days. Choose who takes each subject; the Timetable Incharge applies it.">
        <Card>
        <ul className="divide-y text-sm">
          {leaves.map((l) => (
            <li key={l.requestId} className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <Avatar name={l.employeeName} size="sm" />
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {l.employeeName}
                      <Badge variant={l.status === "APPROVED" ? "approved" : "pending"}>{l.status === "APPROVED" ? "Approved" : "Waiting for Approval"}</Badge>
                    </p>
                    <p className="text-xs text-muted-foreground">{dmy(l.fromDate)} to {dmy(l.toDate)}{l.department ? ` · ${l.department}` : ""}</p>
                  </div>
                </div>
                <Button className="min-h-10 w-full sm:w-auto" variant="outline" onClick={() => toggle(l.requestId)} aria-expanded={openId === l.requestId}>
                  {openId === l.requestId ? "Hide" : "Choose Replacement"}
                </Button>
              </div>
              {openId === l.requestId && (!plan ? <div className="h-16 animate-shimmer rounded-md bg-muted" /> : plan.rows.length === 0 ? (
                <p className="text-xs text-muted-foreground">No current subjects to replace.</p>
              ) : (
                <div className="space-y-2">
                  {plan.rows.map((r) => {
                    const locked = r.status === "APPLIED" || r.status === "HANDED_BACK";
                    return (
                      <div key={r.assignmentId} className="grid items-center gap-2 rounded-md border p-2 sm:grid-cols-[1fr_16rem_auto]">
                        <div className="min-w-0">
                          <p>{r.label}</p>
                          {r.blocked && <p className="text-xs text-destructive">{r.blocked}</p>}
                        </div>
                        <PersonSearchSelect value={picks[r.assignmentId] || "NONE"} disabled={locked} placeholder="Select faculty"
                          selectedLabel={r.toFacultyName} leading={[{ value: "NONE", label: "Not chosen" }]}
                          options={plan.colleagues.map((c) => ({ value: c.id, label: c.name, hint: c.department }))}
                          onValueChange={(v) => setPicks((p) => ({ ...p, [r.assignmentId]: v === "NONE" ? "" : v }))} />
                        <Badge variant="outline">{ROW_LABELS[r.status]}</Badge>
                      </div>
                    );
                  })}
                  <div className="flex justify-end"><Button size="sm" onClick={save} loading={busy}>Save</Button></div>
                </div>
              ))}
            </li>
          ))}
        </ul>
        </Card>
    </CountedSection>
  );
}
