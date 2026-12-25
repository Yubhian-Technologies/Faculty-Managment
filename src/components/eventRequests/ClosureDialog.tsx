"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DocumentUploadField } from "@/components/shared/DocumentUploadField";
import { RequiredMark } from "@/components/shared/ProfileFieldPrimitives";
import { toast } from "@/hooks/useToast";
import type { EventRequest } from "@/lib/eventRequests/types";
import { submitClosure, submitReport } from "./api";
import { EventPhotosField } from "./EventPhotosField";

// Closing the event, after it ends, in one form: (1) the participation report, (2) expenses and certificate. External: travel and daily allowance. Internal: the bill particulars. Both: the
// certificate and the outcomes. Submitting adds the event to the faculty profile, with this certificate.

type Bill = { particulars: string; amount: string; proofUrl: string };

export function ClosureDialog({ request, open, onOpenChange, onSaved }: {
  request: EventRequest; open: boolean; onOpenChange: (open: boolean) => void; onSaved: () => void;
}) {
  const c = request.payload.closure; // set when Accounts returned it: start from what was sent
  const internal = (request.payload.eventType ?? "EXTERNAL") === "INTERNAL";
  const [certificateUrl, setCertificateUrl] = useState(c?.certificateUrl ?? "");
  const r = request.payload.report;
  const [report, setReport] = useState({ summary: r?.summary ?? "", keyLearnings: r?.keyLearnings ?? "", connections: r?.connections ?? "", outcomes: r?.outcomes ?? c?.outcomes ?? "" });
  const [photos, setPhotos] = useState<string[]>(r?.photos ?? []);
  const setR = (key: keyof typeof report, v: string) => setReport((f) => ({ ...f, [key]: v }));
  const [ta, setTa] = useState(c?.travelAllowance !== undefined ? String(c.travelAllowance) : "");
  const [da, setDa] = useState(c?.dailyAllowance !== undefined ? String(c.dailyAllowance) : "");
  const [bills, setBills] = useState<Bill[]>(c?.bills?.length ? c.bills.map((b) => ({ particulars: b.particulars, amount: String(b.amount), proofUrl: b.proofUrl ?? "" })) : [{ particulars: "", amount: "", proofUrl: "" }]);
  const [saving, setSaving] = useState(false);
  const setBill = (i: number, key: keyof Bill, v: string) => setBills((b) => b.map((x, j) => (j === i ? { ...x, [key]: v } : x)));
  const total = bills.reduce((n, b) => n + (Number(b.amount) || 0), 0);

  async function save() {
    const billsOk = bills.length > 0 && bills.every((b) => b.particulars.trim() && b.amount !== "" && Number(b.amount) >= 0 && b.proofUrl);
    const reportOk = Object.values(report).every((v) => v.trim()) && photos.length > 0;
    const ok = reportOk && certificateUrl && (internal ? billsOk : ta !== "" && da !== "" && Number(ta) >= 0 && Number(da) >= 0);
    if (!ok) { toast({ variant: "destructive", title: "Fill in every required field." }); return; }
    setSaving(true);
    try {
      await submitReport(request.id, { ...report, photos });
      await submitClosure(request.id, {
        certificateUrl, outcomes: report.outcomes,
        ...(internal ? { bills: bills.map((b) => ({ particulars: b.particulars, amount: Number(b.amount), proofUrl: b.proofUrl })) } : { travelAllowance: Number(ta), dailyAllowance: Number(da) }),
      });
      toast({ variant: "success", title: "Closure sent to Accounts for verification." });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to close the event" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Close Event</DialogTitle>
          <DialogDescription>{request.payload.title}. Fill in the participation report, then the expenses and certificate. Closing is the final step: the request can&apos;t be changed afterwards. Accounts verifies it, then the event is added to your profile with the certificate.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-sm font-semibold">1. Participation Report</p>
          {([["summary", "Summary"], ["keyLearnings", "Key Learnings"], ["connections", "Connections Established"], ["outcomes", "Outcomes"]] as const).map(([key, label]) => (
            <div key={key} className="space-y-2">
              <Label>{label}<RequiredMark required /></Label>
              <Textarea rows={3} maxLength={3000} value={report[key]} onChange={(e) => setR(key, e.target.value)} />
            </div>
          ))}
          <EventPhotosField value={photos} onChange={setPhotos} />
          <p className="border-t pt-4 text-sm font-semibold">2. {internal ? "Bills" : "Allowances"} and Certificate</p>
          {internal ? (
            <div className="space-y-2">
              <Label>Bill Particulars<RequiredMark required /></Label>
              {bills.map((b, i) => (
                <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_9rem_auto]">
                  <Input value={b.particulars} maxLength={300} placeholder="Particulars" aria-label={`Bill ${i + 1} particulars`} onChange={(e) => setBill(i, "particulars", e.target.value)} />
                  <Input type="number" min={0} value={b.amount} placeholder="Amount (Rs.)" aria-label={`Bill ${i + 1} amount`} onChange={(e) => setBill(i, "amount", e.target.value)} />
                  <Button type="button" variant="outline" size="sm" disabled={bills.length === 1} onClick={() => setBills((x) => x.filter((_, j) => j !== i))}>Remove</Button>
                  <div className="sm:col-span-3">
                    <DocumentUploadField label={`Bill ${i + 1} Image`} required value={b.proofUrl || undefined} uploadEndpoint="/api/upload/event-doc"
                      onUploaded={(url) => setBill(i, "proofUrl", url)} onRemoved={() => setBill(i, "proofUrl", "")} />
                  </div>
                </div>
              ))}
              <div className="flex items-center justify-between">
                <Button type="button" variant="outline" size="sm" onClick={() => setBills((x) => [...x, { particulars: "", amount: "", proofUrl: "" }])}>Add Bill</Button>
                <p className="text-sm font-medium">Total: Rs. {total.toLocaleString("en-IN")}</p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Travel Allowance (Rs.)<RequiredMark required /></Label>
                <Input type="number" min={0} value={ta} onChange={(e) => setTa(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Daily Allowance (Rs.)<RequiredMark required /></Label>
                <Input type="number" min={0} value={da} onChange={(e) => setDa(e.target.value)} />
              </div>
            </div>
          )}
          <DocumentUploadField label="Certificate" required value={certificateUrl || undefined} uploadEndpoint="/api/upload/event-doc"
            onUploaded={setCertificateUrl} onRemoved={() => setCertificateUrl("")} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={() => void save()} loading={saving}>Close Event</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
