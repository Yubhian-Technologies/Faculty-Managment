"use client";

import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { Section, Field, NumField } from "@/components/shared/ProfileFieldPrimitives";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import type { FacultyProfileFields, CitationMetricsRequest } from "@/types";
import { FACT_GRID_COLS_3 } from "@/components/shared/factGrid";

interface RequestFormState {
  totalCitations: string;
  hIndex: string;
  citationsExcludingSelf: string;
  hIndexExcludingSelf: string;
}

function formFromProfile(p: Partial<FacultyProfileFields>): RequestFormState {
  return {
    totalCitations: p.citationsTotal !== undefined ? String(p.citationsTotal) : "",
    hIndex: p.citationsHIndex !== undefined ? String(p.citationsHIndex) : "",
    citationsExcludingSelf: p.citationsExcludingSelf !== undefined ? String(p.citationsExcludingSelf) : "",
    hIndexExcludingSelf: p.citationsHIndexExcludingSelf !== undefined ? String(p.citationsHIndexExcludingSelf) : "",
  };
}

function formFromRequest(r: CitationMetricsRequest): RequestFormState {
  return {
    totalCitations: r.totalCitations !== undefined ? String(r.totalCitations) : "",
    hIndex: r.hIndex !== undefined ? String(r.hIndex) : "",
    citationsExcludingSelf: r.citationsExcludingSelf !== undefined ? String(r.citationsExcludingSelf) : "",
    hIndexExcludingSelf: r.hIndexExcludingSelf !== undefined ? String(r.hIndexExcludingSelf) : "",
  };
}

function RequestFormFields({
  initial, onCancel, onSaved,
}: {
  initial: RequestFormState;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<RequestFormState>(initial);
  const [saving, setSaving] = useState(false);

  function set<K extends keyof RequestFormState>(key: K, value: RequestFormState[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  // All four figures are required and must be whole numbers (0 is a real answer, blank is not).
  const isValid = [form.totalCitations, form.hIndex, form.citationsExcludingSelf, form.hIndexExcludingSelf]
    .every((v) => v.trim() !== "" && Number.isInteger(Number(v)) && Number(v) >= 0);

  async function handleSubmit() {
    if (!isValid) return;
    setSaving(true);
    try {
      const res = await fetch("/api/college/citation-metrics", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({})) as { error?: string };
        toast({ variant: "destructive", title: "Unable to submit", description: json.error });
        return;
      }
      toast({ variant: "success", title: "Submitted for verification" });
      onSaved();
    } catch {
      toast({ variant: "destructive", title: "Network error. Try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Citations &amp; H-Index Growth</DialogTitle>
        <DialogDescription>This is sent to R&amp;D for verification before it appears on your profile.</DialogDescription>
      </DialogHeader>
      <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <NumField label="Total No. of Citations" value={form.totalCitations} onChange={(v) => set("totalCitations", v)} required />
          <NumField label="H-Index" value={form.hIndex} onChange={(v) => set("hIndex", v)} required />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <NumField label="No. of Citations Excluding Self Citations" value={form.citationsExcludingSelf} onChange={(v) => set("citationsExcludingSelf", v)} required />
          <NumField label="H-Index (Excluding Self Citations)" value={form.hIndexExcludingSelf} onChange={(v) => set("hIndexExcludingSelf", v)} required />
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button onClick={() => void handleSubmit()} loading={saving} disabled={!isValid}>Submit</Button>
      </DialogFooter>
    </>
  );
}

// Citation/H-Index metrics - self-submitted, same PENDING/APPROVED/REJECTED
// verification flow as Research Profiles (see /api/college/citation-metrics),
// a single evolving record per person. Only the profile's own owner sees the
// submit/edit affordance and any pending/rejected state; every other viewer
// only ever sees the last APPROVED values, already reflected in
// academicProfile.
export function CitationMetricsSection({
  academicProfile, isOwnProfile,
}: {
  academicProfile: Partial<FacultyProfileFields> | undefined;
  isOwnProfile?: boolean;
}) {
  const p = academicProfile ?? {};
  const [request, setRequest] = useState<CitationMetricsRequest | null>(null);
  const [loaded, setLoaded] = useState(() => !isOwnProfile);
  const [formOpen, setFormOpen] = useState(false);

  function load() {
    fetch("/api/college/citation-metrics")
      .then((r) => r.json() as Promise<{ requests?: CitationMetricsRequest[] }>)
      .then((d) => setRequest(d.requests?.[0] ?? null))
      .catch(() => setRequest(null))
      .finally(() => setLoaded(true));
  }

  useEffect(() => { if (isOwnProfile) load(); }, [isOwnProfile]);

  const isPending = request?.status === "PENDING";
  const isRejected = request?.status === "REJECTED";
  // Step 1 of the two-step check: still with the owner's department R&D
  // Coordinator, who forwards it to R&D. SENT_BACK means they asked for changes.
  const withCoordinator = request?.status === "COORDINATOR_REVIEW";
  const isSentBack = request?.status === "SENT_BACK";
  const initialForm = request && (isPending || isRejected || withCoordinator || isSentBack) ? formFromRequest(request) : formFromProfile(p);

  return (
    <Section number={3} title="Citations & H-Index Growth">
      {isOwnProfile && (
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            {withCoordinator && <Badge variant="pending" className="text-xs">With R&amp;D Coordinator</Badge>}
            {isPending && <Badge variant="pending" className="text-xs">Pending Verification</Badge>}
            {isSentBack && <Badge variant="rejected" className="text-xs">Sent back for changes</Badge>}
            {isRejected && <Badge variant="rejected" className="text-xs">Rejected</Badge>}
          </div>
          {loaded && (
            <Button variant="outline" size="sm" onClick={() => setFormOpen(true)}>
              <Pencil className="h-3.5 w-3.5 mr-1" />{isRejected || isSentBack ? "Edit & Resubmit" : isPending || withCoordinator ? "Edit" : "Add / Edit"}
            </Button>
          )}
        </div>
      )}
      {isRejected && request?.rejectionReason && (
        <p className="text-xs text-destructive">Reason: {request.rejectionReason}</p>
      )}
      {isSentBack && request?.sentBackReason && (
        <p className="text-xs text-destructive">Sent back: {request.sentBackReason}</p>
      )}
      <div className="@container">
        <div className={`grid gap-3 ${FACT_GRID_COLS_3}`}>
          <Field label="Total No. of Citations" value={p.citationsTotal} />
          <Field label="H-Index" value={p.citationsHIndex} />
          <Field label="Citations Excluding Self Citations" value={p.citationsExcludingSelf} />
          <Field label="H-Index (Excl. Self Citations)" value={p.citationsHIndexExcludingSelf} />
        </div>
      </div>

      {isOwnProfile && (
        <Dialog open={formOpen} onOpenChange={setFormOpen}>
          <DialogContent className="w-[95vw] max-w-[1400px] h-[90vh] max-h-[90vh] flex flex-col overflow-hidden">
            {formOpen && (
              <RequestFormFields
                initial={initialForm}
                onCancel={() => setFormOpen(false)}
                onSaved={() => { setFormOpen(false); load(); }}
              />
            )}
          </DialogContent>
        </Dialog>
      )}
    </Section>
  );
}
