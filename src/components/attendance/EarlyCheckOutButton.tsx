"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarCheck, CheckCircle2, ExternalLink, LogOut, RefreshCw, Shuffle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PermissionRequestDialog } from "@/components/leave/PermissionRequestDialog";
import { toast } from "@/hooks/useToast";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { needsPermission, type EarlyCheckOutState, type RemainingPeriod } from "@/lib/attendance/earlyCheckOut";
import { NOT_ASKED_LABEL, type ClassToMark, type DayClass, type NotAskedWhy } from "@/lib/attendance/checkInRule";
import { getQueue, trySyncQueue } from "@/lib/attendance/offlineSubmitQueue";
import type { BlockerState } from "@/lib/checkOutBlockers/rules";

type CheckOutState = EarlyCheckOutState & { toMark?: ClassToMark[]; notAsked?: (Omit<DayClass, "done"> & { why: NotAskedWhy })[]; blockers?: BlockerState };

/** Requests waiting for the person's decision that the college blocks check-out on, and no "check out anyway" yet. */
const isBlocked = (s: CheckOutState | null | undefined) => !!s?.blockers && s.blockers.total > 0 && !s.blockers.overridden;

const COVERED_LABEL: Record<NonNullable<RemainingPeriod["coveredBy"]>, string> = {
  ADJUSTMENT: "Adjustment asked",
  PERMISSION: "Permission applied",
  LEAVE: "On leave",
};

/** Nothing to ask before the face / phone check: not early (or leaving under a standing Attendance Permission) with
 *  no classes left to adjust and none to mark. */
function nothingToAsk(s: CheckOutState): boolean {
  if (isBlocked(s)) return false;
  if (s.toMark?.length) return false;
  if (!s.early) return true;
  return (!!s.permission || !!s.approved) && s.uncovered.length === 0;
}

// The self-attendance pages' Check Out button. Before the college's End Time (Settings > Attendance Timings) a
// check-out is early: classes still left today must each be adjusted (Work Adjustments) or covered by a permission,
// and leaving needs an approved permission (on a holiday worked by choice, only a reason); only then does the face / phone check open (`onProceed(reason)`). The server
// (api/college/attendance/check-out) re-checks all of it. With Check-In for Classes on (Settings, per college), every
// class of today that has started must be marked first (lib/attendance/checkInRule.ts) - attendance saved on this
// device with no internet is synced before asking.
export function EarlyCheckOutButton({ onProceed, variant, size }: { onProceed: (earlyReason?: string) => void; variant?: "secondary"; size?: "sm" }) {
  const [checking, setChecking] = useState(false);
  const [state, setState] = useState<CheckOutState | null>(null);
  const [reason, setReason] = useState("");
  const [anyway, setAnyway] = useState(false);
  const [anywayReason, setAnywayReason] = useState("");
  const [savingAnyway, setSavingAnyway] = useState(false);

  async function checkOutAnyway() {
    setSavingAnyway(true);
    try {
      const res = await fetch("/api/college/attendance/check-out-override", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: anywayReason.trim() }) });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: json.error ?? "Unable to save your reason. Try again." }); return; }
      setAnyway(false); setAnywayReason("");
      await recheck();
    } catch {
      toast({ variant: "destructive", title: "Unable to save your reason. Check the connection and try again." });
    } finally { setSavingAnyway(false); }
  }

  async function check(): Promise<CheckOutState | null> {
    setChecking(true);
    try {
      // Classes marked with no internet are still on this device: send them first, so they count.
      if (getQueue().some((q) => !q.lastError)) await trySyncQueue().catch(() => undefined);
      const res = await fetch("/api/college/attendance/check-out", { cache: "no-store" });
      const json = (await res.json().catch(() => ({}))) as CheckOutState & { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: json.error ?? "Unable to check today's classes. Try again." }); return null; }
      return json;
    } catch {
      toast({ variant: "destructive", title: "Unable to check today's classes. Check the connection and try again." });
      return null;
    } finally { setChecking(false); }
  }

  async function start() {
    const s = await check();
    if (!s) return;
    if (nothingToAsk(s)) { onProceed(undefined); return; }
    setReason(""); setAnyway(false); setAnywayReason("");
    setState(s);
  }

  async function recheck() {
    const s = await check();
    if (!s) return;
    if (nothingToAsk(s)) { setState(null); onProceed(undefined); return; }
    setState(s);
  }

  const uncovered = state?.uncovered ?? [];
  const toMark = state?.toMark ?? [];
  const now = nowInIndia().timeHHMM;
  const lastEnd = uncovered.reduce((m, p) => (p.endTime > m ? p.endTime : m), state?.closingTime ?? "");

  return (
    <>
      <Button onClick={() => void start()} loading={checking && !state} variant={variant} size={size}>
        <LogOut className="h-4 w-4 mr-1.5" /> Check Out
      </Button>

      <Dialog open={!!state} onOpenChange={(o) => { if (!o) setState(null); }}>
        <DialogContent className="max-w-lg">
          {isBlocked(state) ? (
            <>
              <DialogHeader>
                <DialogTitle>Requests Waiting For You</DialogTitle>
                <DialogDescription>
                  Decide these before you check out. They are waiting at your own approval step.
                </DialogDescription>
              </DialogHeader>
              <ul className="divide-y rounded-md border text-sm">
                {state!.blockers!.items.map((i) => (
                  <li key={i.type} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <p className="font-medium">{i.label}</p>
                      <p className="text-xs text-muted-foreground">{i.count}{i.capped ? "+" : ""} waiting</p>
                    </div>
                    <Button asChild size="sm" variant="outline">
                      <Link href={i.href}><ExternalLink className="h-3.5 w-3.5 mr-1" />Open</Link>
                    </Button>
                  </li>
                ))}
              </ul>
              {anyway && (
                <div className="space-y-1.5">
                  <Label htmlFor="anyway-reason">Reason For Checking Out Now</Label>
                  <Textarea id="anyway-reason" value={anywayReason} onChange={(e) => setAnywayReason(e.target.value)} rows={3} maxLength={300} placeholder="Why these cannot be decided before you leave" />
                  <p className="text-xs text-muted-foreground">Your reason and the requests still waiting are recorded in the attendance report.</p>
                </div>
              )}
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setState(null)}>Cancel</Button>
                <Button variant="outline" onClick={() => void recheck()} loading={checking}>
                  <RefreshCw className="h-4 w-4 mr-1" />Check Again
                </Button>
                {state!.blockers!.allowOverride && (anyway ? (
                  <Button disabled={anywayReason.trim().length < 3} loading={savingAnyway} onClick={() => void checkOutAnyway()}>
                    <LogOut className="h-4 w-4 mr-1.5" />Check Out Anyway
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={() => setAnyway(true)}>Check Out Anyway</Button>
                ))}
              </DialogFooter>
            </>
          ) : toMark.length > 0 ? (
            <>
              <DialogHeader>
                <DialogTitle>Mark Your Classes First</DialogTitle>
                <DialogDescription>
                  Every class you had today must be marked before you check out. Classes whose time is over are marked from Mark Attendance &gt;
                  Missed Classes, with a reason.
                </DialogDescription>
              </DialogHeader>
              <ul className="divide-y rounded-md border text-sm">
                {toMark.map((p) => (
                  <li key={`${p.assignmentId}_${p.periodNumber}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <p className="font-medium">Period {p.periodNumber} · {p.startTime}–{p.endTime}</p>
                      <p className="text-xs text-muted-foreground">
                        {p.subjectName}{p.department || p.sectionName ? ` · ${[p.department, p.sectionName].filter(Boolean).join(" ")}` : ""}
                        {p.draft ? " · Saved, not submitted" : ""}{p.via === "LATE" ? " · Time over - mark as missed" : ""}
                      </p>
                    </div>
                    <Button asChild size="sm" variant="outline">
                      <Link href="/panel/mark-attendance"><CalendarCheck className="h-3.5 w-3.5 mr-1" />Mark Attendance</Link>
                    </Button>
                  </li>
                ))}
              </ul>
              {(state?.notAsked?.length ?? 0) > 0 && (
                <p className="text-xs text-muted-foreground">
                  Not asked for: {state!.notAsked!.map((p) => `Period ${p.periodNumber} (${NOT_ASKED_LABEL[p.why]})`).join(", ")}.
                </p>
              )}
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setState(null)}>Cancel</Button>
                <Button variant="outline" onClick={() => void recheck()} loading={checking}>
                  <RefreshCw className="h-4 w-4 mr-1" />Check Again
                </Button>
              </DialogFooter>
            </>
          ) : (<>
          <DialogHeader>
            <DialogTitle>{uncovered.length ? "You Still Have Classes Today" : state && needsPermission(state) ? "Permission Needed" : "Early Check-Out"}</DialogTitle>
            <DialogDescription>
              {state?.closingTime ? <>College hours end at <strong>{state.closingTime}</strong>. </> : null}
              {uncovered.length
                ? "Adjust each class with a colleague, or apply for a permission for the time you are away, before you check out."
                : state && needsPermission(state)
                  ? "To check out before then, apply for a permission until that time. Check out once it is approved."
                  : "You are checking out before the college's closing time. Enter a reason."}
            </DialogDescription>
          </DialogHeader>

          {state && state.periods.length > 0 && (
            <ul className="divide-y rounded-md border text-sm">
              {state.periods.map((p) => (
                <li key={p.slotId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="font-medium">Period {p.periodNumber} · {p.startTime}–{p.endTime}</p>
                    <p className="text-xs text-muted-foreground">
                      {p.subjectName}{p.department || p.sectionName ? ` · ${[p.department, p.sectionName].filter(Boolean).join(" ")}` : ""}
                    </p>
                  </div>
                  {p.coveredBy ? (
                    <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />{COVERED_LABEL[p.coveredBy]}
                    </span>
                  ) : (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/leave/adjustments?adjust=${encodeURIComponent(p.slotId)}`}>
                        <Shuffle className="h-3.5 w-3.5 mr-1" />Adjust Class
                      </Link>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {uncovered.length > 0 ? (
            <DialogFooter className="gap-2 sm:justify-between">
              <PermissionRequestDialog
                preset={{ fromTime: now, toTime: lastEnd || uncovered[uncovered.length - 1].endTime }}
                onSubmitted={() => void recheck()}
              />
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setState(null)}>Cancel</Button>
                <Button variant="outline" onClick={() => void recheck()} loading={checking}>
                  <RefreshCw className="h-4 w-4 mr-1" />Check Again
                </Button>
              </div>
            </DialogFooter>
          ) : state && needsPermission(state) ? (
            <DialogFooter className="gap-2 sm:justify-between">
              <PermissionRequestDialog preset={{ fromTime: now, toTime: state.closingTime ?? now }} onSubmitted={() => void recheck()} />
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setState(null)}>Cancel</Button>
                <Button variant="outline" onClick={() => void recheck()} loading={checking}>
                  <RefreshCw className="h-4 w-4 mr-1" />Check Again
                </Button>
              </div>
            </DialogFooter>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="early-reason">Reason</Label>
                <Textarea id="early-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} placeholder="Why you are leaving early" />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setState(null)}>Cancel</Button>
                <Button disabled={!reason.trim()} onClick={() => { const r = reason.trim(); setState(null); onProceed(r); }}>
                  <LogOut className="h-4 w-4 mr-1.5" />Continue to Check Out
                </Button>
              </DialogFooter>
            </>
          )}
          </>)}
        </DialogContent>
      </Dialog>
    </>
  );
}
