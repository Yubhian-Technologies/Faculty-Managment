"use client";

import { useEffect, useState } from "react";
import { UserCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { formatDateTime } from "@/lib/utils";
import { canAssignIncharge } from "@/lib/budget/incharge";
import type { BudgetRequest } from "@/types";

interface Candidate { uid: string; name: string; designation: string }

const NONE = "__none__";

// HOD only: name (or change / clear) the faculty member who enters this department budget. The in-charge saves
// drafts; only the HOD submits to the Principal. Shown while the budget is still being prepared.
export function BudgetInchargeCard({ request, onChanged }: { request: BudgetRequest; onChanged: () => void }) {
  const editable = canAssignIncharge(request);
  const current = request.budgetInchargeUid ?? "";
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [choice, setChoice] = useState<string>(current || NONE);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!editable) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/college/budget-requests/${request.id}/incharge-candidates`, { cache: "no-store" });
        const d = (await res.json()) as { candidates?: Candidate[]; error?: string };
        if (!res.ok) throw new Error(d.error ?? "Unable to load faculty.");
        if (!cancelled) setCandidates(d.candidates ?? []);
      } catch (err) {
        if (!cancelled) toast({ variant: "destructive", title: "Unable to load faculty", description: err instanceof Error ? err.message : undefined });
      }
    })();
    return () => { cancelled = true; };
  }, [editable, request.id]);

  async function save() {
    setIsSaving(true);
    try {
      const res = await fetch(`/api/college/budget-requests/${request.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ASSIGN_INCHARGE", inchargeUid: choice === NONE ? null : choice }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Unable to save the budget in-charge.");
      }
      toast({ variant: "success", title: choice === NONE ? "Budget in-charge removed." : "Budget in-charge assigned." });
      onChanged();
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to save the budget in-charge", description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsSaving(false);
    }
  }

  // Not being prepared any more: show who it was, nothing to change.
  if (!editable && !current) return null;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <UserCheck className="h-4 w-4 text-primary" />
          Budget In-charge
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          The in-charge enters and edits the items for this budget. You review it and submit it to the Principal.
        </p>

        {editable ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="space-y-2 sm:w-80">
              <Label>Faculty Member</Label>
              <Select value={choice} onValueChange={setChoice}>
                <SelectTrigger><SelectValue placeholder="Select a faculty member" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No in-charge (I will enter it)</SelectItem>
                  {/* Keep a saved in-charge selectable even if they are no longer in the candidate list. */}
                  {current && !candidates.some((c) => c.uid === current) && (
                    <SelectItem value={current}>{request.budgetInchargeName ?? "Current in-charge"}</SelectItem>
                  )}
                  {candidates.map((c) => (
                    <SelectItem key={c.uid} value={c.uid}>{c.name}{c.designation ? ` - ${c.designation}` : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button onClick={() => void save()} loading={isSaving} disabled={choice === (current || NONE)}>
              Save In-charge
            </Button>
          </div>
        ) : (
          <p className="text-sm font-medium">{request.budgetInchargeName}</p>
        )}

        {request.lastDraftByName && request.lastDraftAt && (
          <p className="text-xs text-muted-foreground">
            Items last saved by {request.lastDraftByName} on {formatDateTime(request.lastDraftAt)}.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
