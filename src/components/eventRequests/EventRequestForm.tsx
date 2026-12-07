"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { DocumentUploadField } from "@/components/shared/DocumentUploadField";
import { RequiredMark } from "@/components/shared/ProfileFieldPrimitives";
import { toast } from "@/hooks/useToast";
import { EVENT_TYPE_LABELS, type EventRequest, type EventType } from "@/lib/eventRequests/types";
import { createRequest, editRequest } from "./api";

// The request a faculty member raises. They first say whether the event is Internal (run inside the college, e.g. a
// hackathon) or External (attended elsewhere); the rest of the form follows. It goes to their department's HOD first.

const EMPTY = {
  title: "", startDate: "", endDate: "", venue: "", description: "", brochureUrl: "", expectedOutcomes: "",
  targetAudience: "", accommodation: "" as "" | "yes" | "no", budget: "", // Internal
  purpose: "", registrationFee: "", // External
};

const fromRequest = (r: EventRequest) => {
  const p = r.payload;
  return {
    title: p.title, startDate: p.startDate, endDate: p.endDate, venue: p.venue, description: p.description, brochureUrl: p.brochureUrl ?? "", expectedOutcomes: p.expectedOutcomes,
    targetAudience: p.targetAudience ?? "", accommodation: (p.accommodation === undefined ? "" : p.accommodation ? "yes" : "no") as "" | "yes" | "no", budget: p.budget !== undefined ? String(p.budget) : "",
    purpose: p.purpose ?? "", registrationFee: p.registrationFee !== undefined ? String(p.registrationFee) : "",
  };
};

/** `request` set = editing it (the parent gives the form a new key per request, so it starts filled in). */
export function EventRequestForm({ open, onOpenChange, onCreated, request }: { open: boolean; onOpenChange: (open: boolean) => void; onCreated: () => void; request?: EventRequest | null }) {
  const [eventType, setEventType] = useState<EventType | "">(request ? (request.payload.eventType ?? "EXTERNAL") : "");
  const [form, setForm] = useState(request ? fromRequest(request) : EMPTY);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof EMPTY, value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function submit() {
    const common = form.title.trim() && form.startDate && form.endDate && form.venue.trim() && form.description.trim() && form.expectedOutcomes.trim();
    const own = eventType === "INTERNAL" ? form.targetAudience.trim() && form.accommodation && form.budget !== "" : form.purpose.trim();
    if (!eventType || !common || !own) { toast({ variant: "destructive", title: "Fill in every required field." }); return; }
    setSaving(true);
    try {
      const body = {
        eventType, title: form.title, startDate: form.startDate, endDate: form.endDate, venue: form.venue, description: form.description,
        ...(form.brochureUrl ? { brochureUrl: form.brochureUrl } : {}),
        expectedOutcomes: form.expectedOutcomes,
        ...(eventType === "INTERNAL"
          ? { targetAudience: form.targetAudience, accommodation: form.accommodation === "yes", budget: Number(form.budget) }
          : { purpose: form.purpose, ...(form.registrationFee !== "" ? { registrationFee: Number(form.registrationFee) } : {}) }),
      };
      if (request) await editRequest(request.id, body); else await createRequest(body);
      toast({ variant: "success", title: request ? "Request updated." : "Request submitted to your HOD." });
      if (!request) { setForm(EMPTY); setEventType(""); }
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to submit the request" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{request ? "Edit Event Request" : "New Event Request"}</DialogTitle>
          <DialogDescription>Your HOD decides first, then the Principal, then Accounts.</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label>Type of Event<RequiredMark required /></Label>
          <div className="flex gap-2">
            {(["INTERNAL", "EXTERNAL"] as const).map((t) => (
              <Button key={t} type="button" variant={eventType === t ? "default" : "outline"} disabled={!!request} onClick={() => setEventType(t)}>
                {EVENT_TYPE_LABELS[t]}
              </Button>
            ))}
          </div>
          {request && <p className="text-xs text-muted-foreground">The type can&apos;t be changed. Delete this request and raise a new one to change it.</p>}
        </div>

        {eventType && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label>Event Title<RequiredMark required /></Label>
              <Input value={form.title} maxLength={150} onChange={(e) => set("title", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Start Date<RequiredMark required /></Label>
              <Input type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>End Date<RequiredMark required /></Label>
              <Input type="date" value={form.endDate} onChange={(e) => set("endDate", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Venue<RequiredMark required /></Label>
              <Input value={form.venue} maxLength={200} onChange={(e) => set("venue", e.target.value)} />
            </div>
            {eventType === "EXTERNAL" ? (
              <div className="space-y-2">
                <Label>Registration Fee (Rs.)</Label>
                <Input type="number" min={0} value={form.registrationFee} onChange={(e) => set("registrationFee", e.target.value)} placeholder="Leave blank if none" />
              </div>
            ) : (
              <div className="space-y-2">
                <Label>Accommodation Needed<RequiredMark required /></Label>
                <RadioGroup value={form.accommodation} onValueChange={(v) => set("accommodation", v)} className="flex flex-row gap-4 pt-2">
                  <div className="flex items-center gap-2">
                    <RadioGroupItem value="yes" id="accommodation-yes" />
                    <Label htmlFor="accommodation-yes" className="font-normal cursor-pointer">Yes</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <RadioGroupItem value="no" id="accommodation-no" />
                    <Label htmlFor="accommodation-no" className="font-normal cursor-pointer">No</Label>
                  </div>
                </RadioGroup>
              </div>
            )}
            {eventType === "INTERNAL" && (
              <div className="space-y-2">
                <Label>Budget (Rs.)<RequiredMark required /></Label>
                <Input type="number" min={0} value={form.budget} onChange={(e) => set("budget", e.target.value)} placeholder="Estimated cost of the event" />
              </div>
            )}
            {eventType === "INTERNAL" && (
              <div className="space-y-2 sm:col-span-2">
                <Label>Target Audience<RequiredMark required /></Label>
                <Input value={form.targetAudience} maxLength={500} onChange={(e) => set("targetAudience", e.target.value)} placeholder="For example: II year B.Tech students of all branches" />
              </div>
            )}
            <div className="space-y-2 sm:col-span-2">
              <Label>Description<RequiredMark required /></Label>
              <Textarea rows={3} value={form.description} maxLength={2000} onChange={(e) => set("description", e.target.value)} />
            </div>
            {eventType === "EXTERNAL" && (
              <div className="space-y-2 sm:col-span-2">
                <Label>Purpose of Participation<RequiredMark required /></Label>
                <Textarea rows={2} value={form.purpose} maxLength={1000} onChange={(e) => set("purpose", e.target.value)} />
              </div>
            )}
            <div className="space-y-2 sm:col-span-2">
              <Label>Expected Outcomes<RequiredMark required /></Label>
              <Textarea rows={2} value={form.expectedOutcomes} maxLength={1000} onChange={(e) => set("expectedOutcomes", e.target.value)} />
            </div>
            <DocumentUploadField className="sm:col-span-2" label="Brochure (optional)" value={form.brochureUrl || undefined} uploadEndpoint="/api/upload/event-doc"
              onUploaded={(url) => set("brochureUrl", url)} onRemoved={() => set("brochureUrl", "")} />
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={() => void submit()} loading={saving} disabled={!eventType}>{request ? "Save Changes" : "Submit Request"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
