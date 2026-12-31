"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { TrainingEntryFields } from "@/components/faculty/TrainingEntryFields";
import { RequiredMark } from "@/components/shared/ProfileFieldPrimitives";
import { toast } from "@/hooks/useToast";
import { istDateKey } from "@/lib/attendance/istTime";
import { minEventStartDate, startDateBlockedReason } from "@/lib/eventRequests/rules";
import type { TrainingEntry, TrainingEntryType, TrainingParticipationRole } from "@/types";
import { budgetTotal, EVENT_TYPE_LABELS, type BudgetItem, type EventRequest, type EventType } from "@/lib/eventRequests/types";
import { createRequest, editRequest } from "./api";

// The request a faculty member raises IS their Professional Development & Certifications entry (FDP, Workshop,
// NPTEL/MOOCs, Certification ...): the same fields and dropdowns as the faculty profile, so once the request is fully
// approved and closed after the event, it is added to the profile and never has to be entered again. The only thing asked besides is whether the
// event is Internal (held in the college) or External (held elsewhere). It goes to their department's HOD first.

const NO_ROLE_TYPES = ["MOOC", "CERTIFICATION"];
const CONDUCTED_ONLY_TYPES = ["PLACEMENT_TRAINING", "ALUMNI_TALK"];

/** The profile form's own Participated / Conducted choice. A MOOC / certification has none; Placement Training and Alumni Talks are always Conducted. */
function roleFor(type: string, chosen: TrainingParticipationRole | undefined): TrainingParticipationRole | undefined {
  if (!type || NO_ROLE_TYPES.includes(type)) return undefined;
  if (CONDUCTED_ONLY_TYPES.includes(type)) return "CONDUCTED";
  return chosen;
}

type Draft = Partial<TrainingEntry>;
const BLANK: Draft = { type: "" as TrainingEntryType, titleOfTheProgram: "" };

/** The request, as the profile's form shows it. */
function draftFrom(r: EventRequest): Draft {
  const p = r.payload;
  return {
    ...(p.training ?? { type: "" as TrainingEntryType }),
    titleOfTheProgram: p.title, fromDate: p.startDate, toDate: p.endDate, place: p.venue, nationalInternational: p.eventScope, brochureUrl: p.brochureUrl,
  };
}

const days = (from?: string, to?: string) => (from && to && to >= from ? Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 : undefined);

/** Only what the profile entry keeps for this type and role (the form may still hold fields from a type chosen earlier). */
function trainingBody(t: Draft, role: TrainingParticipationRole | undefined) {
  const type = t.type as TrainingEntryType;
  const hidesBeneficiaries = role === "PARTICIPATED" || type === "MOOC";
  const body: Record<string, unknown> = { type, modeOfTheProgram: t.modeOfTheProgram, ...(role ? { participatedOrConducted: role } : {}) };
  if (type === "OTHER") body.pleaseSpecifyType = t.pleaseSpecifyType;
  if (type === "CERTIFICATION") body.certificationType = t.certificationType;
  if (NO_ROLE_TYPES.includes(type)) body.numberOfWeeks = t.numberOfWeeks;
  if (!hidesBeneficiaries) {
    if (t.beneficiaries) {
      body.beneficiaries = t.beneficiaries;
      if (t.beneficiaries === "STUDENTS") { body.beneficiaryDepartments = t.beneficiaryDepartments ?? []; body.totalCount = t.totalCount ?? 0; }
      else { body.internalCount = t.internalCount ?? 0; body.externalCount = t.externalCount ?? 0; body.totalCount = (t.internalCount ?? 0) + (t.externalCount ?? 0); }
    }
    body.numberOfResourcePersons = t.numberOfResourcePersons ?? 0;
    body.resourcePersonsDetails = (t.resourcePersonsDetails ?? []).map((d) => String(d ?? ""));
  }
  if (role === "CONDUCTED" && t.coConductingFaculty?.length) body.coConductingFaculty = t.coConductingFaculty;
  if (role === "PARTICIPATED" && t.remark?.trim()) body.remark = t.remark;
  if (t.otherDetails?.trim()) body.otherDetails = t.otherDetails;
  return body;
}

function YesNo({ label, value, onChange }: { label: string; value: boolean | null; onChange: (v: boolean) => void }) {
  return (
    <div className="space-y-2 sm:col-span-2">
      <Label>{label}<RequiredMark required /></Label>
      <div className="flex gap-2">
        {([true, false] as const).map((v) => (
          <Button key={String(v)} type="button" variant={value === v ? "default" : "outline"} onClick={() => onChange(v)}>{v ? "Yes" : "No"}</Button>
        ))}
      </div>
    </div>
  );
}

/** `request` set = editing it (the parent gives the form a new key per request, so it starts filled in). */
export function EventRequestForm({ open, onOpenChange, onCreated, request }: { open: boolean; onOpenChange: (open: boolean) => void; onCreated: () => void; request?: EventRequest | null }) {
  const [eventType, setEventType] = useState<EventType | "">(request ? (request.payload.eventType ?? "EXTERNAL") : "");
  const [item, setItem] = useState<Draft>(request ? draftFrom(request) : BLANK);
  const [saving, setSaving] = useState(false);
  const [addToProfile, setAddToProfile] = useState(request?.payload.addToProfile !== false);
  // Internal events: the budget, item by item. Its total is the event's budget (kept on the request, not on the profile).
  const [budget, setBudget] = useState<{ particulars: string; amount: string }[]>(
    request?.payload.budgetItems?.length ? request.payload.budgetItems.map((b) => ({ particulars: b.particulars, amount: String(b.amount) })) : [{ particulars: "", amount: "" }]);
  const setBudgetRow = (i: number, key: "particulars" | "amount", v: string) => setBudget((b) => b.map((x, j) => (j === i ? { ...x, [key]: v } : x)));
  const budgetItems: BudgetItem[] = budget.map((b) => ({ particulars: b.particulars.trim(), amount: Number(b.amount) }));
  // Does the event need a budget, and is any of it needed in advance (the Sundry / Salary Advance Requisition)?
  const [needsBudget, setNeedsBudget] = useState<boolean | null>(request ? (request.payload.budgetNeeded ?? (request.payload.eventType === "INTERNAL")) : null);
  const [estimated, setEstimated] = useState(request?.payload.estimatedBudget !== undefined ? String(request.payload.estimatedBudget) : "");
  const [needsAdvance, setNeedsAdvance] = useState<boolean | null>(request ? !!request.payload.advance : null);
  const [advance, setAdvance] = useState({ amount: request?.payload.advance ? String(request.payload.advance.amount) : "", purpose: request?.payload.advance?.purpose ?? "" });
  const [me, setMe] = useState<{ id?: string; name?: string }>({});
  useEffect(() => {
    if (!open) return;
    fetch("/api/college/faculty/me").then((r) => r.json() as Promise<{ faculty?: { id?: string; legalName?: string; name?: string } }>)
      .then((d) => setMe({ id: d.faculty?.id, name: d.faculty?.legalName ?? d.faculty?.name })).catch(() => {});
  }, [open]);

  const type = (item.type ?? "") as string;
  const role = roleFor(type, item.participatedOrConducted);
  const usesWeeks = NO_ROLE_TYPES.includes(type);
  // A MOOC / certification is measured in weeks on the profile; the request still needs the days it runs for approval.
  const [window, setWindow] = useState({ from: request?.payload.startDate ?? "", to: request?.payload.endDate ?? "" });
  const startDate = usesWeeks ? window.from : item.fromDate ?? "";
  const endDate = usesWeeks ? window.to : item.toDate ?? "";
  const today = istDateKey();
  const minStartDate = !request ? minEventStartDate(today) : undefined;

  async function submit() {
    const missing = !eventType || !type || !item.titleOfTheProgram?.trim() || !startDate || !endDate || !item.place?.trim() || !item.nationalInternational || !item.modeOfTheProgram
      || (!usesWeeks && !role) || (type === "OTHER" && !item.pleaseSpecifyType?.trim()) || (type === "CERTIFICATION" && !item.certificationType) || (usesWeeks && item.numberOfWeeks === undefined);
    if (missing) { toast({ variant: "destructive", title: "Fill in every required field." }); return; }
    if (needsBudget === null) { toast({ variant: "destructive", title: "Choose whether this event needs a budget." }); return; }
    if (needsBudget && eventType === "EXTERNAL" && !(Number(estimated) > 0)) { toast({ variant: "destructive", title: "Enter the estimated budget." }); return; }
    if (needsBudget && needsAdvance === null) { toast({ variant: "destructive", title: "Choose whether the budget is needed in advance." }); return; }
    if (needsBudget && needsAdvance) {
      if (!(Number(advance.amount) > 0) || !advance.purpose.trim()) { toast({ variant: "destructive", title: "Enter the advance required and its purpose." }); return; }
      const total = eventType === "INTERNAL" ? budgetTotal(budgetItems.map((b) => ({ ...b, amount: b.amount || 0 }))) : Number(estimated);
      if (Number(advance.amount) > total) { toast({ variant: "destructive", title: "The advance can't be more than the estimated budget." }); return; }
    }
    if (needsBudget && eventType === "INTERNAL" && !budget.every((b) => b.particulars.trim() && b.amount !== "" && Number(b.amount) >= 0)) {
      toast({ variant: "destructive", title: "Enter the particulars and amount for every budget item." }); return;
    }
    if (!request) {
      const dateBlocked = startDateBlockedReason(startDate, today);
      if (dateBlocked) { toast({ variant: "destructive", title: dateBlocked }); return; }
    }
    if (endDate < startDate) { toast({ variant: "destructive", title: "The end date can't be before the start date." }); return; }
    setSaving(true);
    try {
      const body = {
        eventType, title: item.titleOfTheProgram!.trim(), startDate, endDate, venue: item.place!.trim(), eventScope: item.nationalInternational,
        ...(item.brochureUrl ? { brochureUrl: item.brochureUrl } : {}),
        training: trainingBody(item, role),
        addToProfile,
        budgetNeeded: needsBudget,
        ...(needsBudget && eventType === "INTERNAL" ? { budgetItems } : {}),
        ...(needsBudget && eventType === "EXTERNAL" ? { estimatedBudget: Number(estimated) } : {}),
        ...(needsBudget && needsAdvance ? { advance: { amount: Number(advance.amount), purpose: advance.purpose.trim() } } : {}),
      };
      if (request) await editRequest(request.id, body); else await createRequest(body);
      toast({ variant: "success", title: request?.status === "APPROVED" ? "Re-request submitted to your HOD." : request ? "Request updated." : "Request submitted to your HOD." });
      if (!request) { setItem(BLANK); setBudget([{ particulars: "", amount: "" }]); setNeedsBudget(null); setEstimated(""); setNeedsAdvance(null); setAdvance({ amount: "", purpose: "" }); setEventType(""); setWindow({ from: "", to: "" }); }
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to submit the request" });
    } finally {
      setSaving(false);
    }
  }

  const shown = { ...item, duration: days(startDate, endDate) } as TrainingEntry;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Small until the kind of event is chosen, then a bounded dialog so the surrounding layout/sidebar remains visible. */}
      <DialogContent className={eventType ? "max-h-[90vh] w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-3xl" : "max-h-[90vh] overflow-y-auto sm:max-w-lg"}>
        <div className="grid w-full gap-6">
        <DialogHeader>
          <DialogTitle>{request ? "Edit Event Request" : "New Event Request"}</DialogTitle>
          <DialogDescription>Your HOD decides first, then the Principal, then Accounts. After the event, close it to add it to your profile under FDPs, Workshops, NPTEL/MOOCs and Certifications.</DialogDescription>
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

        {request?.status === "APPROVED" && (
          <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="note">
            This request is already approved. Saving a change sends it through your HOD, the Principal and Accounts again as a Re-Request, and it needs fresh approval from all three.
          </p>
        )}

        {eventType && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TrainingEntryFields item={shown} update={(patch) => setItem((cur) => ({ ...cur, ...patch }))}
              ownerFacultyId={me.id} ownerFacultyName={me.name} hideCertificate minFromDate={minStartDate} />
            <YesNo label="Does this event need a budget?" value={needsBudget} onChange={(v) => { setNeedsBudget(v); if (!v) setNeedsAdvance(null); }} />
            {needsBudget && eventType === "INTERNAL" && (
              <div className="space-y-2 sm:col-span-2">
                <Label>Bill Particulars (Budget)<RequiredMark required /></Label>
                {budget.map((b, i) => (
                  <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_10rem_auto]">
                    <Input value={b.particulars} maxLength={300} placeholder="Item" aria-label={`Budget item ${i + 1}`} onChange={(e) => setBudgetRow(i, "particulars", e.target.value)} />
                    <Input type="number" min={0} value={b.amount} placeholder="Amount (Rs.)" aria-label={`Budget item ${i + 1} amount`} onChange={(e) => setBudgetRow(i, "amount", e.target.value)} />
                    <Button type="button" variant="outline" size="sm" disabled={budget.length === 1} onClick={() => setBudget((x) => x.filter((_, j) => j !== i))}>Remove</Button>
                  </div>
                ))}
                <div className="flex items-center justify-between">
                  <Button type="button" variant="outline" size="sm" onClick={() => setBudget((x) => [...x, { particulars: "", amount: "" }])}>Add Item</Button>
                  <p className="text-sm font-medium">Total Budget: Rs. {budgetTotal(budgetItems.map((b) => ({ ...b, amount: b.amount || 0 }))).toLocaleString("en-IN")}</p>
                </div>
              </div>
            )}
            {needsBudget && eventType === "EXTERNAL" && (
              <div className="space-y-2">
                <Label>Estimated Budget (Rs.)<RequiredMark required /></Label>
                <Input type="number" min={0} value={estimated} placeholder="Registration, travel, stay and so on" onChange={(e) => setEstimated(e.target.value)} />
              </div>
            )}
            {needsBudget && <YesNo label="Is the budget needed in advance?" value={needsAdvance} onChange={setNeedsAdvance} />}
            {needsBudget && needsAdvance && (
              <div className="space-y-3 rounded-lg border bg-muted/30 p-4 sm:col-span-2">
                <div>
                  <p className="text-sm font-medium">Sundry / Salary Advance Requisition</p>
                  <p className="text-xs text-muted-foreground">Your name, department, designation and college are filled in for you. After approval, print the form, sign it and take it to Accounts.</p>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Name of the Employee</Label>
                    <Input value={me.name ?? ""} disabled readOnly />
                  </div>
                  <div className="space-y-2">
                    <Label>Advance Required (Rs.)<RequiredMark required /></Label>
                    <Input type="number" min={0} value={advance.amount} onChange={(e) => setAdvance((a) => ({ ...a, amount: e.target.value }))} />
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label>Purpose<RequiredMark required /></Label>
                    <Input value={advance.purpose} maxLength={500} onChange={(e) => setAdvance((a) => ({ ...a, purpose: e.target.value }))} />
                  </div>
                </div>
              </div>
            )}
            {usesWeeks && (
              <>
                <div className="space-y-2">
                  <Label>Start Date<RequiredMark required /></Label>
                  <Input type="date" value={window.from} max={window.to || undefined} min={minStartDate} onChange={(e) => setWindow((w) => ({ ...w, from: e.target.value }))} />
                </div>
                <div className="space-y-2">
                  <Label>End Date<RequiredMark required /></Label>
                  <Input type="date" value={window.to} min={window.from && (!minStartDate || window.from >= minStartDate) ? window.from : minStartDate} onChange={(e) => setWindow((w) => ({ ...w, to: e.target.value }))} />
                </div>
              </>
            )}
          </div>
        )}

        {eventType && (
          <label className="flex items-start gap-3 text-sm">
            <Switch className="mt-0.5" checked={addToProfile} onCheckedChange={setAddToProfile} />
            <span>Add this event to my faculty profile once Accounts verifies the closure<span className="block text-xs text-muted-foreground">Switch off for small events you do not want on your profile.</span></span>
          </label>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={() => void submit()} loading={saving} disabled={!eventType}>{request?.status === "APPROVED" ? "Submit Re-Request" : request ? "Save Changes" : "Submit Request"}</Button>
        </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
