"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { nextPick } from "@/lib/gatePasses/pick";
import { gatePassInputSchema, GRACE_MAX, hhmmMinus, minutesOf, REASON_MAX, REASON_MIN } from "@/lib/gatePasses/rules";
import type { GatePassPeriodChoice } from "@/lib/gatePasses/types";
import { cn, formatTime12h } from "@/lib/utils";
import { raisePass } from "./api";
import { absentNote, periodsText, permissionNote, timeRange } from "./format";

const REASONS = ["Not feeling well", "Medical appointment", "Family emergency", "Personal work at home"];
const GRACE_CHOICES = [0, 10, 15, 20, 30];

const chip = (on: boolean) => cn(
  "min-h-10 rounded-full border px-4 text-sm transition-colors",
  on ? "border-primary bg-primary/10 font-medium text-primary" : "border-input bg-background hover:bg-accent",
);

function Step({ n, title, hint, children }: { n: number; title: string; hint: string; children: React.ReactNode }) {
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="flex items-center gap-2 text-base font-medium">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary" aria-hidden>{n}</span>
        {title}
      </legend>
      <p className="text-xs text-muted-foreground">{hint}</p>
      {children}
    </fieldset>
  );
}

const FieldError = ({ id, children }: { id: string; children: React.ReactNode }) => <p id={id} className="text-xs text-destructive" role="alert">{children}</p>;

export function RequestForm({ periods, onRaised }: { periods: GatePassPeriodChoice[]; onRaised?: (id: string) => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [grace, setGrace] = useState("0");
  const [otherGrace, setOtherGrace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false); // problems are named after the first press of Request, not while filling in

  // A period that has started since the page loaded can no longer be given away, so it drops out of the pick - and only the
  // stretch after it is kept, which stays continuous.
  const started = new Set(periods.filter((p) => p.started).map((p) => p.period));
  const chosen = picked.filter((n) => !started.has(n));
  const rows = periods.filter((p) => chosen.includes(p.period));
  const first = rows[0], last = rows[rows.length - 1];

  const graceNumber = grace.trim() === "" ? 0 : Number(grace);
  const errors = {
    periods: chosen.length === 0 ? "Pick at least one period." : null,
    reason: !gatePassInputSchema.shape.reason.safeParse(reason).success ? `Enter a reason of at least ${REASON_MIN} characters.` : null,
    grace: !Number.isInteger(graceNumber) || graceNumber < 0 || graceNumber > GRACE_MAX ? `Enter whole minutes from 0 to ${GRACE_MAX}.` : null,
  };
  const shown = tried ? errors : { periods: null, reason: null, grace: errors.grace };

  const leaveFrom = first && !errors.grace ? hhmmMinus(first.startTime, graceNumber) : first?.startTime;
  // Leaving early can reach into a period this pass does not cover.
  const cutInto = first && leaveFrom ? periods.find((p) => p.period < first.period && minutesOf(p.endTime) > minutesOf(leaveFrom)) : undefined;
  const cover = { periods: rows, permissionPeriods: rows.filter((p) => p.permitted).map((p) => p.period) };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    const bad = errors.periods ? "gp-periods" : errors.reason ? "gp-reason" : errors.grace ? "gp-grace" : null;
    if (bad) {
      const el = document.getElementById(bad);
      el?.scrollIntoView({ block: "center" });
      el?.focus({ preventScroll: true });
      return;
    }
    setBusy(true);
    try {
      const pass = await raisePass({ reason, periods: chosen, ...(graceNumber > 0 ? { graceMinutes: graceNumber } : {}) });
      toast({ title: "Gate pass requested." });
      await queryClient.invalidateQueries({ queryKey: ["gate-passes"] });
      onRaised?.(pass.id);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to raise the gate pass." });
      await queryClient.invalidateQueries({ queryKey: ["gate-passes", "status"] }); // a period may have started, or the reason may now be on screen instead of the form
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-4 sm:p-6">
      <form onSubmit={submit} className="space-y-6" noValidate>
        <Step n={1} title="Periods *" hint="Tap the periods you will miss, one next to the other. Tapping a period further away starts again from there.">
          <ul id="gp-periods" tabIndex={-1} className="grid grid-cols-2 gap-2 rounded-md lg:grid-cols-4" aria-label="Today's periods" aria-describedby={shown.periods ? "gp-periods-error" : undefined}>
            {periods.map((p) => {
              const on = chosen.includes(p.period);
              return (
                <li key={p.period}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    disabled={p.started}
                    onClick={() => setPicked(nextPick(chosen, p.period))}
                    className={cn(
                      "flex h-full min-h-16 w-full flex-col justify-center gap-1 rounded-md border p-3 text-left text-sm transition-colors",
                      on ? "border-primary bg-primary/10" : "border-input bg-background",
                      p.started ? "cursor-not-allowed bg-muted opacity-50" : !on && "hover:bg-accent",
                    )}
                  >
                    <span className="flex items-center justify-between gap-2 font-medium">Period {p.period}{on && <Check className="size-4 text-primary" aria-hidden />}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{p.started ? "Started" : timeRange(p.startTime, p.endTime)}</span>
                    {p.permitted && !p.started && <span className="text-xs text-primary">Permission approved</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {shown.periods && <FieldError id="gp-periods-error">{shown.periods}</FieldError>}
        </Step>

        <Step n={2} title="Reason *" hint="Pick one or write your own. Your approver reads this.">
          <div className="flex flex-wrap gap-2">
            {REASONS.map((r) => <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} className={chip(reason === r)}>{r}</button>)}
          </div>
          <Textarea id="gp-reason" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REASON_MAX} rows={2} placeholder="Write your reason"
            aria-invalid={!!shown.reason} aria-describedby={shown.reason ? "gp-reason-error" : undefined} className={cn(shown.reason && "border-destructive")} />
          <div className="flex justify-between gap-3">
            {shown.reason ? <FieldError id="gp-reason-error">{shown.reason}</FieldError> : <span />}
            <span className="text-xs text-muted-foreground tabular-nums">{reason.length}/{REASON_MAX}</span>
          </div>
        </Step>

        <Step n={3} title="Leave Early" hint="Optional. Specify how long before the scheduled period you need to leave. Your approver may adjust this.">
          <div className="flex flex-wrap gap-2">
            {GRACE_CHOICES.map((g) => {
              const on = !otherGrace && graceNumber === g;
              return <button key={g} type="button" aria-pressed={on} onClick={() => { setOtherGrace(false); setGrace(String(g)); }} className={chip(on)}>{g === 0 ? "On time" : `${g} min`}</button>;
            })}
            <button type="button" aria-pressed={otherGrace} onClick={() => setOtherGrace(true)} className={chip(otherGrace)}>Other</button>
          </div>
          {otherGrace && (
            <Input id="gp-grace" aria-label="Minutes to leave early" type="number" inputMode="numeric" min={0} max={GRACE_MAX} step={1} value={grace} onChange={(e) => setGrace(e.target.value)}
              aria-invalid={!!shown.grace} aria-describedby={shown.grace ? "gp-grace-error" : undefined} className={cn("w-32", shown.grace && "border-destructive")} />
          )}
          {shown.grace && <FieldError id="gp-grace-error">{shown.grace}</FieldError>}
        </Step>

        <div className="space-y-2 rounded-md border bg-muted p-4 text-sm" aria-live="polite">
          {first && last && leaveFrom ? (
            <>
              <p className="font-medium">{periodsText(chosen)}: leave from {formatTime12h(leaveFrom)}, valid until {formatTime12h(last.endTime)}</p>
              {[permissionNote(cover), absentNote(cover) && `If approved: ${absentNote(cover)}`].filter(Boolean).map((t) => <p key={t} className="text-muted-foreground">{t}</p>)}
              {cutInto && <p className="text-amber-800">Period {cutInto.period} ends at {formatTime12h(cutInto.endTime)}, but you are leaving at {formatTime12h(leaveFrom)}. This pass does not cover Period {cutInto.period}, so you may be marked absent for it.</p>}
            </>
          ) : <p className="text-muted-foreground">Select your periods to indicate when you need to leave.</p>}
        </div>

        <Button type="submit" loading={busy} disabled={busy} className="w-full sm:w-auto">Request Gate Pass</Button>
      </form>
    </Card>
  );
}
