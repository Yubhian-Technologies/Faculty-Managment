"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import type { AttendanceRegularization, DayHalf, RegularizationKind, RegularizationOutcome } from "@/types/attendanceRegularization";

// Dialogs for a pending attendance day (Not Checked In / Not Checked Out): the person gives a reason or asks for a leave
// (POST /api/college/attendance/regularizations), the approver decides or returns it (POST .../[id]).

export interface LeaveChoice { code: string; name: string; halfDayAllowed: boolean; unlimited: boolean }

export const KIND_LABEL: Record<RegularizationKind, string> = { NOT_CHECKED_IN: "Not Checked In", NOT_CHECKED_OUT: "Not Checked Out" };
export const OUTCOME_LABEL: Record<RegularizationOutcome, string> = { PRESENT: "Present", HALF_DAY: "Half Day", LEAVE: "Leave", LOP: "Loss of Pay" };
const HALF_LABEL: Record<DayHalf, string> = { FN: "Forenoon", AN: "Afternoon" };
const REASON_MIN = 5;
const REASON_MAX = 300;

export function askText(r: Pick<AttendanceRegularization, "ask">, leaveTypes: LeaveChoice[]): string {
  const a = r.ask;
  if (!a) return "Nothing sent";
  if (a.type === "LEAVE") {
    const name = leaveTypes.find((t) => t.code === a.leaveTypeCode)?.name ?? a.leaveTypeCode ?? "Leave";
    return `${name}${a.half ? ` (${HALF_LABEL[a.half]})` : ""}`;
  }
  const times = [a.claimedCheckIn && `came ${a.claimedCheckIn}`, a.claimedCheckOut && `left ${a.claimedCheckOut}`].filter(Boolean).join(", ");
  return times ? `Reason (${times})` : "Reason";
}

export function decisionText(r: Pick<AttendanceRegularization, "decision">, leaveTypes: LeaveChoice[]): string {
  const d = r.decision;
  if (!d) return "";
  if (d.outcome === "LEAVE") {
    const name = leaveTypes.find((t) => t.code === d.leaveTypeCode)?.name ?? d.leaveTypeCode ?? "Leave";
    return `${name}${d.half ? ` (${HALF_LABEL[d.half]})` : ""}`;
  }
  if (d.outcome === "HALF_DAY" && d.half) return `Half Day (${HALF_LABEL[d.half]} worked)`;
  return OUTCOME_LABEL[d.outcome];
}

async function post(url: string, body: unknown): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      toast({ variant: "destructive", title: "Unable to save.", description: json.error });
      return false;
    }
    return true;
  } catch {
    toast({ variant: "destructive", title: "Unable to save.", description: "Check your internet connection and try again." });
    return false;
  }
}

function HalfSelect({ value, onChange, allowFull, id }: { value: DayHalf | ""; onChange: (v: DayHalf | "") => void; allowFull: boolean; id: string }) {
  return (
    <Select value={value || "FULL"} onValueChange={(v) => onChange(v === "FULL" ? "" : (v as DayHalf))}>
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent>
        {allowFull && <SelectItem value="FULL">Whole Day</SelectItem>}
        <SelectItem value="FN">Forenoon</SelectItem>
        <SelectItem value="AN">Afternoon</SelectItem>
      </SelectContent>
    </Select>
  );
}

// ─── The person ────────────────────────────────────────────────────────────

export function SendRegularizationDialog({ open, onOpenChange, day, leaveTypes, onSent }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  day: { date: string; kind: RegularizationKind; checkIn?: string } | null;
  leaveTypes: LeaveChoice[];
  onSent: () => void;
}) {
  const [type, setType] = useState<"REASON" | "LEAVE">("REASON");
  const [reason, setReason] = useState("");
  const [leaveTypeCode, setLeaveTypeCode] = useState("");
  const [half, setHalf] = useState<DayHalf | "">("");
  const [cameAt, setCameAt] = useState("");
  const [leftAt, setLeftAt] = useState("");
  const [saving, setSaving] = useState(false);
  // The form starts empty each time: the caller mounts it with key = the day.

  if (!day) return null;
  const choice = leaveTypes.find((t) => t.code === leaveTypeCode);

  async function send() {
    if (!day) return;
    if (reason.trim().length < REASON_MIN) { toast({ variant: "destructive", title: "Enter a reason." }); return; }
    if (type === "LEAVE" && !leaveTypeCode) { toast({ variant: "destructive", title: "Select a leave type." }); return; }
    setSaving(true);
    const ask = type === "LEAVE"
      ? { type, reason: reason.trim(), leaveTypeCode, ...(half ? { half } : {}) }
      : { type, reason: reason.trim(), ...(cameAt && day.kind === "NOT_CHECKED_IN" ? { claimedCheckIn: cameAt } : {}), ...(leftAt ? { claimedCheckOut: leftAt } : {}) };
    const ok = await post("/api/college/attendance/regularizations", { date: day.date, ask });
    setSaving(false);
    if (!ok) return;
    toast({ title: "Sent for a decision." });
    onOpenChange(false);
    onSent();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{KIND_LABEL[day.kind]} - {dmy(day.date)}</DialogTitle>
          <DialogDescription>
            {day.kind === "NOT_CHECKED_OUT" && day.checkIn ? `You checked in at ${day.checkIn} and did not check out. ` : "No check-in was recorded for this day. "}
            Give a reason or apply a leave. Your HOD decides Present, Half Day, a leave or Loss of Pay; until then the day counts as Loss of Pay in payroll.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex gap-2">
            <Button type="button" size="sm" variant={type === "REASON" ? "default" : "outline"} onClick={() => setType("REASON")}>Give Reason</Button>
            <Button type="button" size="sm" variant={type === "LEAVE" ? "default" : "outline"} onClick={() => setType("LEAVE")}>Apply Leave</Button>
          </div>
          {type === "LEAVE" ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="reg-leave-type">Leave Type</Label>
                <Select value={leaveTypeCode} onValueChange={(v) => { setLeaveTypeCode(v); setHalf(""); }}>
                  <SelectTrigger id="reg-leave-type"><SelectValue placeholder="Select" /></SelectTrigger>
                  <SelectContent>{leaveTypes.map((t) => <SelectItem key={t.code} value={t.code}>{t.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              {choice?.halfDayAllowed && (
                <div className="space-y-1.5">
                  <Label htmlFor="reg-leave-half">For</Label>
                  <HalfSelect id="reg-leave-half" value={half} onChange={setHalf} allowFull />
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {day.kind === "NOT_CHECKED_IN" && (
                <div className="space-y-1.5">
                  <Label htmlFor="reg-came">I Came At (Optional)</Label>
                  <Input id="reg-came" type="time" value={cameAt} onChange={(e) => setCameAt(e.target.value)} />
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="reg-left">I Left At (Optional)</Label>
                <Input id="reg-left" type="time" value={leftAt} onChange={(e) => setLeftAt(e.target.value)} />
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="reg-reason">Reason</Label>
            <Textarea id="reg-reason" rows={3} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={() => void send()} disabled={saving}>{saving ? "Sending..." : "Send"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── The approver ──────────────────────────────────────────────────────────

export interface DecideTarget {
  id: string; // `${uid}_${YYYY-MM-DD}`
  name: string;
  date: string;
  kind: RegularizationKind;
  checkIn?: string;
  request?: AttendanceRegularization; // absent = nothing sent for the day
  /** Where DECIDE / RETURN go (a unit head: the Functional Units route in the member's college). */
  actionUrl?: string;
}

export function DecideRegularizationDialog({ open, onOpenChange, target, leaveTypes, onDone }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  target: DecideTarget | null;
  leaveTypes: LeaveChoice[];
  onDone: () => void;
}) {
  // Starts from what was asked (a leave ask -> that leave; else Present with the claimed / recorded times). The caller
  // mounts it with key = the day, so each opening starts fresh.
  const ask = target?.request?.ask;
  const [outcome, setOutcome] = useState<RegularizationOutcome>(ask?.type === "LEAVE" ? "LEAVE" : "PRESENT");
  const [leaveTypeCode, setLeaveTypeCode] = useState(ask?.type === "LEAVE" ? ask.leaveTypeCode ?? "" : "");
  const [half, setHalf] = useState<DayHalf | "">(ask?.type === "LEAVE" ? ask.half ?? "" : "");
  const [checkIn, setCheckIn] = useState(ask?.claimedCheckIn ?? target?.checkIn ?? "");
  const [checkOut, setCheckOut] = useState(ask?.claimedCheckOut ?? "");
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);

  if (!target) return null;
  const choice = leaveTypes.find((t) => t.code === leaveTypeCode);
  const showTimes = outcome === "PRESENT" || outcome === "HALF_DAY";

  async function decide() {
    if (!target) return;
    if (outcome === "LEAVE" && !leaveTypeCode) { toast({ variant: "destructive", title: "Select a leave type." }); return; }
    if (outcome === "HALF_DAY" && !half) { toast({ variant: "destructive", title: "Select the half worked." }); return; }
    if (outcome === "LOP" && remarks.trim().length < REASON_MIN) { toast({ variant: "destructive", title: "Enter a remark for Loss of Pay." }); return; }
    setSaving(true);
    const decision = {
      outcome,
      remarks: remarks.trim(),
      ...(outcome === "LEAVE" ? { leaveTypeCode } : {}),
      ...((outcome === "LEAVE" || outcome === "HALF_DAY") && half ? { half } : {}),
      ...(showTimes && checkIn ? { checkIn } : {}),
      ...(showTimes && checkOut ? { checkOut } : {}),
    };
    const ok = await post(target.actionUrl ?? `/api/college/attendance/regularizations/${encodeURIComponent(target.id)}`, {
      action: "DECIDE", decision, ...(target.request ? { version: target.request.version } : {}),
    });
    setSaving(false);
    if (!ok) return;
    toast({ title: "Day decided." });
    onOpenChange(false);
    onDone();
  }

  async function sendBack() {
    if (!target?.request) return;
    if (remarks.trim().length < REASON_MIN) { toast({ variant: "destructive", title: "Enter remarks to return it." }); return; }
    setSaving(true);
    const ok = await post(target.actionUrl ?? `/api/college/attendance/regularizations/${encodeURIComponent(target.id)}`, { action: "RETURN", remarks: remarks.trim() });
    setSaving(false);
    if (!ok) return;
    toast({ title: "Returned to the faculty member." });
    onOpenChange(false);
    onDone();
  }

  const r = target.request;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{target.name} - {dmy(target.date)}</DialogTitle>
          <DialogDescription>
            {KIND_LABEL[target.kind]}{target.checkIn ? ` (checked in at ${target.checkIn})` : ""}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {r?.ask ? (
            <div className="rounded-md border bg-muted/40 p-3 text-sm">
              <p className="font-medium">Asked: {askText(r, leaveTypes)}</p>
              <p className="mt-1 text-muted-foreground break-words [overflow-wrap:anywhere]">{r.ask.reason}</p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing has been sent for this day yet. You can still decide it.</p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="dec-outcome">Decision</Label>
              <Select value={outcome} onValueChange={(v) => { setOutcome(v as RegularizationOutcome); setHalf(""); }}>
                <SelectTrigger id="dec-outcome"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(OUTCOME_LABEL) as RegularizationOutcome[]).map((o) => <SelectItem key={o} value={o}>{OUTCOME_LABEL[o]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {outcome === "LEAVE" && (
              <div className="space-y-1.5">
                <Label htmlFor="dec-leave">Leave Type</Label>
                <Select value={leaveTypeCode} onValueChange={(v) => { setLeaveTypeCode(v); setHalf(""); }}>
                  <SelectTrigger id="dec-leave"><SelectValue placeholder="Select" /></SelectTrigger>
                  <SelectContent>{leaveTypes.map((t) => <SelectItem key={t.code} value={t.code}>{t.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            {outcome === "HALF_DAY" && (
              <div className="space-y-1.5">
                <Label htmlFor="dec-half">Half Worked</Label>
                <HalfSelect id="dec-half" value={half} onChange={setHalf} allowFull={false} />
              </div>
            )}
            {outcome === "LEAVE" && choice?.halfDayAllowed && (
              <div className="space-y-1.5">
                <Label htmlFor="dec-leave-half">Leave For</Label>
                <HalfSelect id="dec-leave-half" value={half} onChange={setHalf} allowFull />
              </div>
            )}
            {showTimes && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="dec-in">Check-In</Label>
                  <Input id="dec-in" type="time" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="dec-out">Check-Out</Label>
                  <Input id="dec-out" type="time" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
                </div>
              </>
            )}
          </div>
          {outcome === "LEAVE" && <p className="text-xs text-muted-foreground">The leave is taken from the faculty member&apos;s balance.</p>}
          <div className="space-y-1.5">
            <Label htmlFor="dec-remarks">Remarks{outcome === "LOP" ? "" : " (Optional)"}</Label>
            <Textarea id="dec-remarks" rows={2} maxLength={REASON_MAX} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </div>
        </div>
        <DialogFooter className="gap-2">
          {r?.status === "PENDING" && (
            <Button variant="outline" onClick={() => void sendBack()} disabled={saving}>Return</Button>
          )}
          <Button onClick={() => void decide()} disabled={saving}>{saving ? "Saving..." : "Decide"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
