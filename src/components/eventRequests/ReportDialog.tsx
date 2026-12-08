"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RequiredMark } from "@/components/shared/ProfileFieldPrimitives";
import { toast } from "@/hooks/useToast";
import type { EventRequest } from "@/lib/eventRequests/types";
import { submitReport } from "./api";
import { EventPhotosField } from "./EventPhotosField";

// The participation report, after the event ends.

export function ReportDialog({ request, open, onOpenChange, onSaved }: {
  request: EventRequest; open: boolean; onOpenChange: (open: boolean) => void; onSaved: () => void;
}) {
  const r = request.payload.report;
  const [form, setForm] = useState({ summary: r?.summary ?? "", keyLearnings: r?.keyLearnings ?? "", connections: r?.connections ?? "", outcomes: r?.outcomes ?? "" });
  const [photos, setPhotos] = useState<string[]>(r?.photos ?? []);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function save() {
    if (Object.values(form).some((v) => !v.trim())) { toast({ variant: "destructive", title: "Fill in every required field." }); return; }
    if (photos.length === 0) { toast({ variant: "destructive", title: "Add at least one photograph." }); return; }
    setSaving(true);
    try {
      await submitReport(request.id, { ...form, photos });
      toast({ variant: "success", title: "Participation report submitted." });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to submit the report" });
    } finally {
      setSaving(false);
    }
  }

  const fields: { key: keyof typeof form; label: string }[] = [
    { key: "summary", label: "Summary" }, { key: "keyLearnings", label: "Key Learnings" },
    { key: "connections", label: "Connections Established" }, { key: "outcomes", label: "Outcomes" },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Participation Report</DialogTitle>
          <DialogDescription>{request.payload.title}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {fields.map((f) => (
            <div key={f.key} className="space-y-2">
              <Label>{f.label}<RequiredMark required /></Label>
              <Textarea rows={3} maxLength={3000} value={form[f.key]} onChange={(e) => set(f.key, e.target.value)} />
            </div>
          ))}
          <EventPhotosField value={photos} onChange={setPhotos} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={() => void save()} loading={saving}>Submit Report</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
