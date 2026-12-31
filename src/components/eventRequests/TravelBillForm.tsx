"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Info, Lock, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dmy } from "@/lib/utils";
import { buildTravelBill, journeyTimingProblem, proofsOwed, receiptFrom, travelBillShape, travelExtract, type TravelBillInput } from "@/lib/eventRequests/travelBill";
import { fetchBillHeader } from "./api";
import { TravelBillView } from "./TravelBillView";
import { ProofOrReceipt, type ReceiptDraft } from "./ProofOrReceipt";
import { NA, OTHER_EXPENSES, type EventRequest, type OtherExpenseKey, type TravelBill } from "@/lib/eventRequests/types";

// The Travelling Expenses Bill of an external event, filled while closing it. Four short steps, then a preview of the
// printed bill. Blank boxes are saved as N/A; what is required is a proof for every other expense that has an amount, and
// the certificate. What the request already knows (dates, place, purpose, claimant, college, approvers, designation) is
// filled in for them, and every total is worked out here.

type Leg = { departureDate: string; departureTime: string; arrivalDate: string; arrivalTime: string; from: string; to: string; ticketDetails: string; fare: string; proofUrl: string; receipt?: ReceiptDraft };
type Local = { date: string; from: string; to: string; distance: string; mode: string; farePaid: string; purpose: string };
type Expense = { amount: string; proofUrl: string; receipt?: ReceiptDraft };

export interface TravelDraft {
  legs: Leg[];
  placeOfStay: string; daysStayed: string; daRate: string;
  locals: Local[];
  expenses: Record<OtherExpenseKey, Expense>;
  /** Proofs: each is mandatory once an amount is entered for what it covers, and not asked for before. */
  stayProofUrl: string; // stay bills
  stayReceipt?: ReceiptDraft;
  certified: boolean;
}

const emptyLeg = (): Leg => ({ departureDate: "", departureTime: "", arrivalDate: "", arrivalTime: "", from: "", to: "", ticketDetails: "", fare: "", proofUrl: "" });
/** Keeps a journey possible: the arrival never before the departure, so a time that no longer fits is cleared. */
function settledLeg(l: Leg): Leg {
  const out = { ...l };
  if (out.departureDate && out.arrivalDate && out.arrivalDate < out.departureDate) out.arrivalDate = out.departureDate;
  if (out.arrivalDate && out.arrivalDate === out.departureDate && out.departureTime && out.arrivalTime && out.arrivalTime <= out.departureTime) out.arrivalTime = "";
  return out;
}

const TIME_OPTIONS = Array.from({ length: 96 }, (_, n) => `${String(Math.floor(n / 4)).padStart(2, "0")}:${String((n % 4) * 15).padStart(2, "0")}`);
const clock12 = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };

/** A time list (every 15 minutes) that offers only the times that are possible: with `after`, nothing at or before it. */
function TimeSelect({ value, onChange, after, label }: { value: string; onChange: (v: string) => void; after?: string; label: string }) {
  const options = TIME_OPTIONS.filter((t) => !after || t > after);
  if (value && !options.includes(value)) options.unshift(value);
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
      <option value="">--</option>
      {options.map((t) => <option key={t} value={t}>{clock12(t)}</option>)}
    </select>
  );
}

const emptyLocal = (): Local => ({ date: "", from: "", to: "", distance: "", mode: "", farePaid: "", purpose: "" });
const draftOf = (r: { date: string; towards: string; recipientName: string } | undefined): ReceiptDraft | undefined => (r ? { date: r.date, towards: r.towards, recipientName: r.recipientName } : undefined);
const blank = (v: string | undefined) => (!v || v === NA ? "" : v);
const numText = (n: number | undefined) => (n === undefined ? "" : String(n));
const num = (v: string) => (v.trim() === "" || Number.isNaN(Number(v)) ? undefined : Math.max(0, Number(v)));
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** Whole days from the first to the last day of the event, both counted. */
function eventDays(start: string, end: string) {
  const ms = Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.max(1, Math.round(ms / 86_400_000) + 1) : 1;
}

const emptyExpenses = (): TravelDraft["expenses"] => ({
  travellingIncidentals: { amount: "", proofUrl: "" }, telephone: { amount: "", proofUrl: "" }, postage: { amount: "", proofUrl: "" },
  stationery: { amount: "", proofUrl: "" }, others: { amount: "", proofUrl: "" },
});

export function initialTravelDraft(request: EventRequest): TravelDraft {
  const p = request.payload;
  const saved: TravelBill | undefined = p.closure?.travelBill;
  if (saved) {
    const expenses = emptyExpenses();
    for (const [k] of OTHER_EXPENSES) expenses[k] = { amount: numText(saved.extract[k]), proofUrl: saved.expenseProofs?.[k] ?? "", receipt: draftOf(saved.expenseReceipts?.[k]) };
    return {
      legs: saved.journeys.length ? saved.journeys.map((j) => ({ departureDate: blank(j.departureDate), departureTime: blank(j.departureTime), arrivalDate: blank(j.arrivalDate), arrivalTime: blank(j.arrivalTime), from: blank(j.from), to: blank(j.to), ticketDetails: blank(j.ticketDetails), fare: numText(j.fare), proofUrl: j.proofUrl ?? "", receipt: draftOf(j.receipt) })) : [emptyLeg()],
      placeOfStay: blank(saved.placeOfStay), daysStayed: numText(saved.daysStayed), daRate: numText(saved.dailyAllowanceRate),
      locals: saved.localConveyance.map((l) => ({ date: blank(l.date), from: blank(l.from), to: blank(l.to), distance: blank(l.distance), mode: blank(l.mode), farePaid: numText(l.farePaid), purpose: blank(l.purpose) })),
      expenses, stayProofUrl: saved.stayProofUrl ?? "", stayReceipt: draftOf(saved.stayReceipt), certified: false,
    };
  }
  return {
    // The journey out is started for them: from the event dates and place.
    legs: [{ ...emptyLeg(), departureDate: p.startDate, arrivalDate: p.startDate, to: p.venue }],
    placeOfStay: p.venue, daysStayed: String(eventDays(p.startDate, p.endDate)), daRate: "",
    locals: [], expenses: emptyExpenses(), stayProofUrl: "", certified: false,
  };
}

const stayAmount = (d: TravelDraft) => (num(d.daysStayed) ?? 0) * (num(d.daRate) ?? 0);

/** The draft as the closure API takes it (blank amounts stay out; blank text is turned into N/A by the server). */
export function travelDraftToInput(d: TravelDraft): TravelBillInput {
  const amounts = Object.fromEntries(OTHER_EXPENSES.map(([k]) => [k, num(d.expenses[k].amount)]));
  return {
    journeys: d.legs.map((l) => ({ ...l, fare: num(l.fare), proofUrl: l.proofUrl || undefined, receipt: receiptFrom(l.receipt, num(l.fare)) })),
    placeOfStay: d.placeOfStay, daysStayed: num(d.daysStayed), dailyAllowanceRate: num(d.daRate),
    localConveyance: d.locals.map((l) => ({ ...l, farePaid: num(l.farePaid) })),
    ...amounts,
    stayProofUrl: d.stayProofUrl || undefined,
    stayReceipt: receiptFrom(d.stayReceipt, stayAmount(d)),
    expenseReceipts: Object.fromEntries(OTHER_EXPENSES.map(([k]) => [k, receiptFrom(d.expenses[k].receipt, num(d.expenses[k].amount))])),
    expenseProofs: Object.fromEntries(OTHER_EXPENSES.map(([k]) => [k, d.expenses[k].proofUrl || undefined])),
    certified: true,
  } as TravelBillInput;
}

/** What is still missing before the bill can be sent, or null. */
export function travelDraftProblem(d: TravelDraft): string | null {
  const owed = proofsOwed(travelDraftToInput(d));
  for (const [i, l] of d.legs.entries()) { const t = journeyTimingProblem(l, i + 1); if (t) return t; }
  const input = travelDraftToInput(d);
  for (const [i, l] of d.legs.entries()) if ((num(l.fare) ?? 0) > 0 && !l.proofUrl && !input.journeys[i].receipt) return l.receipt ? `Complete the receipt for journey ${i + 1}.` : `Upload the ticket for journey ${i + 1}.`;
  if (owed.stay && !d.stayProofUrl && !input.stayReceipt) return d.stayReceipt ? "Complete the receipt for the stay." : "Upload the stay bills.";
  for (const [k, label] of OTHER_EXPENSES) {
    if ((num(d.expenses[k].amount) ?? 0) > 0 && !d.expenses[k].proofUrl && !input.expenseReceipts?.[k]) return d.expenses[k].receipt ? `Complete the receipt for ${label}.` : `Upload the proof for ${label}.`;
  }
  return d.certified ? null : "Tick the certificate at the end of the bill.";
}

// ── Pieces ────────────────────────────────────────────────────────────────────

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return <div className={`min-w-0 space-y-1.5 ${className ?? ""}`}><Label className="block truncate text-xs font-medium text-muted-foreground">{label}</Label>{children}</div>;
}

/** A number box with the rupee sign inside it, so no label has to carry "(Rs.)". */
function Money({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className="relative">
      <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">₹</span>
      <Input type="number" min={0} inputMode="decimal" className="pl-7" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Step({ n, title, hint, action, children }: { n: number; title: string; hint: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <header className="flex flex-wrap items-center gap-3 border-b bg-muted/30 px-4 py-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{n}</span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold leading-tight">{title}</h3>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        {action}
      </header>
      <div className="space-y-3 p-4">{children}</div>
    </section>
  );
}

function Item({ title, onRemove, children }: { title: string; onRemove?: () => void; children: React.ReactNode }) {
  return (
    <div className="space-y-3 rounded-lg border bg-background p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
        {onRemove && <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-muted-foreground hover:text-destructive" aria-label={`Remove ${title}`} onClick={onRemove}><Trash2 className="h-3.5 w-3.5" /></Button>}
      </div>
      {children}
    </div>
  );
}

export function TravelBillForm({ request, draft, onChange }: { request: EventRequest; draft: TravelDraft; onChange: (d: TravelDraft) => void }) {
  const p = request.payload;
  const [view, setView] = useState<"fill" | "preview">("fill");
  // The college and the claimant's designation come from the server's records, for the preview's header.
  const [header, setHeader] = useState<{ collegeName: string; designation: string }>({ collegeName: "Loading...", designation: "Loading..." });
  useEffect(() => {
    let live = true;
    fetchBillHeader().then((h) => { if (live) setHeader(h); }).catch(() => { if (live) setHeader({ collegeName: NA, designation: NA }); });
    return () => { live = false; };
  }, []);
  const set = <K extends keyof TravelDraft>(key: K, v: TravelDraft[K]) => onChange({ ...draft, [key]: v });
  const setLeg = (i: number, key: keyof Leg, v: string) => set("legs", draft.legs.map((l, j) => (j === i ? settledLeg({ ...l, [key]: v }) : l)));
  const patchLeg = (i: number, patch: Partial<Leg>) => set("legs", draft.legs.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const setLocal = (i: number, key: keyof Local, v: string) => set("locals", draft.locals.map((l, j) => (j === i ? { ...l, [key]: v } : l)));
  const setExpense = (k: OtherExpenseKey, patch: Partial<Expense>) => set("expenses", { ...draft.expenses, [k]: { ...draft.expenses[k], ...patch } });
  const x = travelExtract(travelDraftToInput(draft));
  const problem = travelDraftProblem(draft);
  const owed = proofsOwed(travelDraftToInput(draft));

  // What the server will save, built the same way; college and designation are only known there.
  const approvers = [...new Set(request.history.filter((h) => h.action === "APPROVE" && h.actorUid !== "system").map((h) => h.actorName))];
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const tourDates = p.startDate === p.endDate ? dmy(p.startDate) : `${dmy(p.startDate)} to ${dmy(p.endDate)}`;
  const preview = () => buildTravelBill(travelBillShape.parse({ ...travelDraftToInput(draft), certified: true }), {
    ...header, tourApprovedBy: approvers.join(", ") || NA,
    claimantName: request.requesterName || NA, tourAdvance: p.advance?.amount, purposeOfJourney: p.purpose?.trim() || p.title,
  });

  const summary = ([
    ["Travelling Expenses", x.travellingExpenses], ["D.A. / Hotel Bills", x.daOrHotel], ["Local Conveyance", x.localConveyance],
    ...OTHER_EXPENSES.map(([k, label]) => [label, num(draft.expenses[k].amount) ?? 0]),
  ] as [string, number][]).filter(([, v]) => v > 0);

  const certifyBox = (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-4 text-sm">
      <Checkbox checked={draft.certified} onCheckedChange={(v) => set("certified", v === true)} className="mt-0.5" />
      <span>
        <span className="font-semibold">Certificate</span>
        <span className="block text-muted-foreground">I certify that I have not claimed this bill previously, that I have incurred the local conveyance amounts above, and that I have actually travelled in the class and mode of journey mentioned in this bill.</span>
      </span>
    </label>
  );

  const toggle = (
    <div className="inline-flex rounded-lg border bg-muted/40 p-0.5" role="tablist" aria-label="Bill view">
      {([["fill", "Fill Details"], ["preview", "Preview Bill"]] as const).map(([k, label]) => (
        <Button key={k} type="button" role="tab" aria-selected={view === k} size="sm" variant={view === k ? "default" : "ghost"} onClick={() => setView(k)}>{label}</Button>
      ))}
    </div>
  );

  if (view === "preview") {
    return (
      <div className="space-y-4">
        {toggle}
        <TravelBillView bill={preview()} date={today} tourDates={tourDates} />
        <p className="flex items-start gap-2 text-xs text-muted-foreground"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />This is the printed bill exactly as it will be sent. N/A marks what you left blank.</p>
        {certifyBox}
        <div><Button type="button" variant="outline" size="sm" onClick={() => setView("fill")}>Back to Details</Button></div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {toggle}

      <div className="flex gap-3 rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <div className="space-y-1">
          <p className="font-medium text-foreground">Already filled in for you</p>
          <p className="text-muted-foreground">College, designation, approvers, your name, purpose ({p.purpose?.trim() || p.title}), event dates ({tourDates}) and place ({p.venue}). Leave a box blank if it does not apply; it is saved as N/A.</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div>
          <h3 className="text-sm font-semibold">Tour Advance Drawn</h3>
          <p className="text-xs text-muted-foreground">Taken from your event request. It can&apos;t be changed here.</p>
        </div>
        <div role="textbox" aria-readonly="true" aria-label="Tour advance drawn" className="flex h-10 w-full cursor-not-allowed select-none items-center rounded-md border border-dashed bg-muted/60 px-3 text-sm sm:w-56">
          <span className="flex items-center gap-2 font-medium text-muted-foreground"><Lock className="h-3.5 w-3.5" />{p.advance ? inr(p.advance.amount) : NA}</span>
        </div>
      </div>

      <Step n={1} title="Journey" hint="One card for each train, bus or flight, each with its own ticket."
        action={<Button type="button" variant="outline" size="sm" onClick={() => set("legs", [...draft.legs, emptyLeg()])}><Plus className="mr-1 h-3.5 w-3.5" />Add Journey</Button>}>
        {draft.legs.map((l, i) => (
          <Item key={i} title={`Journey ${i + 1}`} onRemove={draft.legs.length > 1 ? () => set("legs", draft.legs.filter((_, j) => j !== i)) : undefined}>
            <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
              <Field label="From"><Input maxLength={100} value={l.from} onChange={(e) => setLeg(i, "from", e.target.value)} /></Field>
              <ArrowRight className="mb-2.5 hidden h-4 w-4 text-muted-foreground sm:block" />
              <Field label="To"><Input maxLength={100} value={l.to} onChange={(e) => setLeg(i, "to", e.target.value)} /></Field>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="grid grid-cols-[1fr_7rem] gap-2">
                <Field label="Departure Date"><Input type="date" value={l.departureDate} max={l.arrivalDate || undefined} onChange={(e) => setLeg(i, "departureDate", e.target.value)} /></Field>
                <Field label="Time"><TimeSelect label={`Journey ${i + 1} departure time`} value={l.departureTime} onChange={(v) => setLeg(i, "departureTime", v)} /></Field>
              </div>
              <div className="grid grid-cols-[1fr_7rem] gap-2">
                <Field label="Arrival Date"><Input type="date" min={l.departureDate || undefined} value={l.arrivalDate} onChange={(e) => setLeg(i, "arrivalDate", e.target.value)} /></Field>
                <Field label="Time"><TimeSelect label={`Journey ${i + 1} arrival time`} value={l.arrivalTime} after={l.arrivalDate && l.arrivalDate === l.departureDate ? l.departureTime : ""} onChange={(v) => setLeg(i, "arrivalTime", v)} /></Field>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_10rem]">
              <Field label="Ticket Details (Train / Bus, PNR or Ticket No.)"><Input maxLength={300} value={l.ticketDetails} onChange={(e) => setLeg(i, "ticketDetails", e.target.value)} /></Field>
              <Field label="Fare"><Money label={`Journey ${i + 1} fare`} value={l.fare} onChange={(v) => setLeg(i, "fare", v)} /></Field>
            </div>
            <ProofOrReceipt label="Ticket" needed={(num(l.fare) ?? 0) > 0} amount={num(l.fare)} towards={`Journey ${i + 1} ticket (${[l.from, l.to].filter(Boolean).join(" to ") || "travel"})`} collegeName={header.collegeName}
              proofUrl={l.proofUrl} receipt={l.receipt} onProof={(url) => patchLeg(i, { proofUrl: url })} onReceipt={(r) => patchLeg(i, { receipt: r })} />
          </Item>
        ))}
      </Step>

      <Step n={2} title="Stay" hint="Where you stayed, for how long, and your stay bills.">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_8rem_10rem]">
          <Field label="Place of Stay"><Input maxLength={200} value={draft.placeOfStay} onChange={(e) => set("placeOfStay", e.target.value)} /></Field>
          <Field label="Days Stayed"><Input type="number" min={0} value={draft.daysStayed} onChange={(e) => set("daysStayed", e.target.value)} /></Field>
          <Field label="D.A. per Day"><Money label="D.A. per day" value={draft.daRate} onChange={(v) => set("daRate", v)} /></Field>
        </div>
        <p className="text-xs text-muted-foreground">D.A. / Hotel Bills = days stayed × D.A. per day = <span className="font-medium text-foreground">{x.daOrHotel > 0 ? inr(x.daOrHotel) : NA}</span></p>
        <ProofOrReceipt label="Stay Bills (hotel / lodging)" needed={owed.stay} amount={x.daOrHotel || undefined} towards="Stay (hotel / lodging)" collegeName={header.collegeName}
          proofUrl={draft.stayProofUrl} receipt={draft.stayReceipt} onProof={(url) => set("stayProofUrl", url)} onReceipt={(r) => set("stayReceipt", r)} />
      </Step>

      <Step n={3} title="Local Conveyance" hint="Auto, taxi or metro used at the place of visit. No bills needed. Skip if none."
        action={<Button type="button" variant="outline" size="sm" onClick={() => set("locals", [...draft.locals, { ...emptyLocal(), date: p.startDate }])}><Plus className="mr-1 h-3.5 w-3.5" />Add Local Trip</Button>}>
        {draft.locals.length === 0 && <p className="rounded-lg border border-dashed py-6 text-center text-xs text-muted-foreground">No local trips added. This part will show N/A on the bill.</p>}
        {draft.locals.map((l, i) => (
          <Item key={i} title={`Trip ${i + 1}`} onRemove={() => set("locals", draft.locals.filter((_, j) => j !== i))}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[10rem_1fr_1fr]">
              <Field label="Date"><Input type="date" value={l.date} onChange={(e) => setLocal(i, "date", e.target.value)} /></Field>
              <Field label="From"><Input maxLength={100} value={l.from} onChange={(e) => setLocal(i, "from", e.target.value)} /></Field>
              <Field label="To"><Input maxLength={100} value={l.to} onChange={(e) => setLocal(i, "to", e.target.value)} /></Field>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_10rem]">
              <Field label="Distance"><Input maxLength={50} placeholder="e.g. 12 km" value={l.distance} onChange={(e) => setLocal(i, "distance", e.target.value)} /></Field>
              <Field label="Mode"><Input maxLength={50} placeholder="e.g. Auto" value={l.mode} onChange={(e) => setLocal(i, "mode", e.target.value)} /></Field>
              <Field label="Fare Paid"><Money label={`Trip ${i + 1} fare paid`} value={l.farePaid} onChange={(v) => setLocal(i, "farePaid", v)} /></Field>
            </div>
            <Field label="Purpose"><Input maxLength={200} value={l.purpose} onChange={(e) => setLocal(i, "purpose", e.target.value)} /></Field>
          </Item>
        ))}
      </Step>

      <Step n={4} title="Other Expenses" hint="Enter only what you spent. A proof is required for every amount you enter.">
        <div className="divide-y rounded-lg border">
          {OTHER_EXPENSES.map(([k, label]) => {
            const e = draft.expenses[k];
            const filled = (num(e.amount) ?? 0) > 0;
            return (
              <div key={k} className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1.4fr)] sm:items-start">
                <p className="text-sm font-medium sm:pt-7">{label}</p>
                <Field label="Amount"><Money label={`${label} amount`} value={e.amount} onChange={(v) => setExpense(k, { amount: v })} /></Field>
                <ProofOrReceipt label="Proof" needed={filled} amount={num(e.amount)} towards={label} collegeName={header.collegeName}
                  proofUrl={e.proofUrl} receipt={e.receipt} onProof={(url) => setExpense(k, { proofUrl: url })} onReceipt={(r) => setExpense(k, { receipt: r })} />
              </div>
            );
          })}
        </div>
      </Step>

      <section className="rounded-xl border bg-card p-4">
        <div className="flex items-baseline justify-between">
          <h3 className="text-sm font-semibold">Bill Summary</h3>
          <p className="text-lg font-semibold">{inr(x.total)}</p>
        </div>
        {summary.length > 0 ? (
          <dl className="mt-2 grid grid-cols-1 gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
            {summary.map(([label, v]) => <div key={label} className="flex justify-between gap-2"><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{inr(v)}</dd></div>)}
          </dl>
        ) : <p className="mt-1 text-xs text-muted-foreground">Amounts you enter appear here.</p>}
      </section>

      {certifyBox}
      {problem && <p className="text-xs text-muted-foreground">Before you close the event: {problem.charAt(0).toLowerCase()}{problem.slice(1)}</p>}
    </div>
  );
}
