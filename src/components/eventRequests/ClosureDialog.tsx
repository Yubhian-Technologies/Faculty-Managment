"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DocumentUploadField } from "@/components/shared/DocumentUploadField";
import { RequiredMark } from "@/components/shared/ProfileFieldPrimitives";
import { toast } from "@/hooks/useToast";
import type { EventRequest } from "@/lib/eventRequests/types";
import { fetchBillHeader, submitClosure, submitReport } from "./api";
import { ProofOrReceipt, type ReceiptDraft } from "./ProofOrReceipt";
import { receiptFrom } from "@/lib/eventRequests/travelBill";
import { EventPhotosField } from "./EventPhotosField";
import { initialTravelDraft, TravelBillForm, travelDraftProblem, travelDraftToInput, type TravelDraft } from "./TravelBillForm";

// Closing the event, after it ends, in one form: (1) the participation report, (2) expenses and certificate. External: the Travelling Expenses Bill. Internal: the bill particulars. Both: the
// certificate and the outcomes. Submitting adds the event to the faculty profile, with this certificate.

type Bill = { particulars: string; amount: string; proofUrl: string; receipt?: ReceiptDraft };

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
  const [travel, setTravel] = useState<TravelDraft>(() => initialTravelDraft(request));
  const [bills, setBills] = useState<Bill[]>(c?.bills?.length ? c.bills.map((b) => ({ particulars: b.particulars, amount: String(b.amount), proofUrl: b.proofUrl ?? "", receipt: b.receipt ? { date: b.receipt.date, towards: b.receipt.towards, recipientName: b.receipt.recipientName } : undefined })) : [{ particulars: "", amount: "", proofUrl: "" }]);
  const [saving, setSaving] = useState(false);
  const [collegeName, setCollegeName] = useState("");
  useEffect(() => { if (internal) fetchBillHeader().then((h) => setCollegeName(h.collegeName)).catch(() => setCollegeName("")); }, [internal]);
  const setBill = (i: number, key: keyof Bill, v: string) => setBills((b) => b.map((x, j) => (j === i ? { ...x, [key]: v } : x)));
  const total = bills.reduce((n, b) => n + (Number(b.amount) || 0), 0);

  async function save() {
    const billsOk = bills.length > 0 && bills.every((b) => b.particulars.trim() && b.amount !== "" && Number(b.amount) >= 0 && (b.proofUrl || receiptFrom(b.receipt, Number(b.amount))));
    const reportOk = Object.values(report).every((v) => v.trim()) && photos.length > 0;
    const travelProblem = internal ? null : travelDraftProblem(travel);
    const ok = reportOk && certificateUrl && (internal ? billsOk : !travelProblem);
    if (!ok) { toast({ variant: "destructive", title: reportOk && certificateUrl && travelProblem ? travelProblem : "Fill in every required field." }); return; }
    setSaving(true);
    try {
      await submitReport(request.id, { ...report, photos });
      await submitClosure(request.id, {
        certificateUrl, outcomes: report.outcomes,
        ...(internal ? { bills: bills.map((b) => { const receipt = receiptFrom(b.receipt, Number(b.amount)); return { particulars: b.particulars, amount: Number(b.amount), ...(receipt ? { receipt } : { proofUrl: b.proofUrl }) }; }) } : { travelBill: travelDraftToInput(travel) }),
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
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <DialogHeader className="border-b px-6 py-4 pr-12">
          <DialogTitle>Close Event</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-foreground">{request.payload.title}</span>
            <span className="mt-1 block">Closing is the final step and the request can&apos;t be changed afterwards. Accounts verifies it, then the event is added to your profile with the certificate.</span>
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-8 overflow-y-auto bg-muted/20 px-6 py-6">
          <section className="space-y-4">
            <PartHeading n={1} title="Participation Report" hint="What happened at the event and what came out of it." />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {([["summary", "Summary"], ["keyLearnings", "Key Learnings"], ["connections", "Connections Established"], ["outcomes", "Outcomes"]] as const).map(([key, label]) => (
                <div key={key} className="space-y-2">
                  <Label>{label}<RequiredMark required /></Label>
                  <Textarea rows={4} maxLength={3000} className="bg-background" value={report[key]} onChange={(e) => setR(key, e.target.value)} />
                </div>
              ))}
            </div>
            <EventPhotosField value={photos} onChange={setPhotos} />
          </section>

          <section className="space-y-4 border-t pt-8">
            <PartHeading n={2} title={internal ? "Bills and Certificate" : "Travelling Expenses Bill and Certificate"} hint={internal ? "The bills of the event and your certificate." : "Fill the bill step by step, preview it, then upload your certificate."} />
            {internal ? (
              <div className="space-y-3 rounded-xl border bg-card p-4">
                <Label>Bill Particulars<RequiredMark required /></Label>
                {bills.map((b, i) => (
                  <div key={i} className="grid grid-cols-1 gap-2 rounded-lg border bg-background p-3 sm:grid-cols-[1fr_9rem_auto]">
                    <Input value={b.particulars} maxLength={300} placeholder="Particulars" aria-label={`Bill ${i + 1} particulars`} onChange={(e) => setBill(i, "particulars", e.target.value)} />
                    <Input type="number" min={0} value={b.amount} placeholder="Amount (Rs.)" aria-label={`Bill ${i + 1} amount`} onChange={(e) => setBill(i, "amount", e.target.value)} />
                    <Button type="button" variant="outline" size="sm" disabled={bills.length === 1} onClick={() => setBills((x) => x.filter((_, j) => j !== i))}>Remove</Button>
                    <div className="sm:col-span-3">
                      <ProofOrReceipt label={`Bill ${i + 1} Image`} needed amount={Number(b.amount) || undefined} towards={b.particulars.trim() || `Bill ${i + 1}`} collegeName={collegeName}
                        proofUrl={b.proofUrl} receipt={b.receipt} onProof={(url) => setBills((x) => x.map((y, j) => (j === i ? { ...y, proofUrl: url } : y)))} onReceipt={(r) => setBills((x) => x.map((y, j) => (j === i ? { ...y, receipt: r } : y)))} />
                    </div>
                  </div>
                ))}
                <div className="flex items-center justify-between">
                  <Button type="button" variant="outline" size="sm" onClick={() => setBills((x) => [...x, { particulars: "", amount: "", proofUrl: "" }])}>Add Bill</Button>
                  <p className="text-sm font-medium">Total: Rs. {total.toLocaleString("en-IN")}</p>
                </div>
              </div>
            ) : (
              <TravelBillForm request={request} draft={travel} onChange={setTravel} />
            )}
            <div className="rounded-xl border bg-card p-4">
              <DocumentUploadField label="Certificate" required value={certificateUrl || undefined} uploadEndpoint="/api/upload/event-doc"
                onUploaded={setCertificateUrl} onRemoved={() => setCertificateUrl("")} />
            </div>
          </section>
        </div>

        <DialogFooter className="border-t bg-background px-6 py-4">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={() => void save()} loading={saving}>Close Event</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PartHeading({ n, title, hint }: { n: number; title: string; hint: string }) {
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Part {n} of 2</p>
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}
