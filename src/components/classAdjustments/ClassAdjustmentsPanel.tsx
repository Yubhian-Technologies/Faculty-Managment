"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, CalendarClock, CalendarRange, Repeat2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChoiceRow } from "@/components/ui/choice-row";
import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import { HodBulkAdjustDialog } from "@/components/classAdjustments/HodBulkAdjustDialog";
import type { ClassAdjustment, ClassAdjustmentLeg } from "@/types";
import { isLapsedRequest } from "@/lib/classAdjustments/rules";

// "Adjust / Swap a Class" on Work Adjustments (lib/classAdjustments/server.ts): a faculty member hands a period to a
// colleague who teaches that section (the colleague teaches their own subject in it), or swaps periods with them on
// the same day. The colleague accepts or declines here; an HOD can arrange it for their department's faculty.

type Row = ClassAdjustment & { id: string; createdAt: string | null };
type ListName = "mine" | "department";
interface ListResponse { myFacultyId: string; mine: Row[]; mineNext: string | null; isHod: boolean; canArrange?: boolean; department: Row[]; departmentNext: string | null; departmentFaculty: { id: string; name: string; department: string }[] }

interface SwapOption { slotId: string; periodNumber: number; startTime: string; endTime: string; sectionName: string; subjectName: string; myAssignments: { id: string; subjectName: string }[]; blocked: string | null }
interface CandidateOption { facultyId: string; name: string; department: string; assignments: { id: string; subjectName: string }[]; busy: string | null; swaps: SwapOption[] }
interface PeriodOption { slotId: string; periodNumber: number; startTime: string; endTime: string; sectionName: string; subjectName: string; blocked: string | null; candidates: CandidateOption[]; elective?: { batch: string; slots: { sectionName: string }[] } }
interface OptionsResponse { faculty: { id: string; name: string }; periods: PeriodOption[]; noClassReason: string | null; swapDate?: string | null; swapNoClassReason?: string | null; error?: string }

const STATUS_LABEL: Record<ClassAdjustment["status"], string> = { PENDING: "Waiting", ACCEPTED: "In Force", DECLINED: "Declined", CANCELLED: "Cancelled" };
const STATUS_CLASS: Record<ClassAdjustment["status"], string> = {
  PENDING: "border-amber-200 bg-amber-50 text-amber-800",
  ACCEPTED: "border-green-200 bg-green-50 text-green-800",
  DECLINED: "text-muted-foreground",
  CANCELLED: "text-muted-foreground",
};

function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}
function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function niceDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}
// A swap on two different days names the day in front of each leg.
function legText(l: ClassAdjustmentLeg, day?: string): string {
  if (l.elective) return `${day ? `${niceDate(day)} · ` : ""}${l.sectionName} · Period ${l.periodNumber}${l.startTime && l.endTime ? ` (${l.startTime}-${l.endTime})` : ""}: ${l.fromFacultyName} (${l.fromSubjectName}, elective ${l.elective.batch}) → ${l.toFacultyName} takes the attendance`;
  return `${day ? `${niceDate(day)} · ` : ""}${l.sectionName} · Period ${l.periodNumber}${l.startTime && l.endTime ? ` (${l.startTime}-${l.endTime})` : ""}: ${l.fromFacultyName} (${l.fromSubjectName}) → ${l.toFacultyName} teaches ${l.toSubjectName}`;
}

async function readError(res: Response, fallback: string): Promise<string> {
  const d = (await res.json().catch(() => ({}))) as { error?: string };
  return d.error ?? fallback;
}

function RowCard({ r, actions }: { r: Row; actions?: React.ReactNode }) {
  const lapsed = isLapsedRequest(r, istToday());
  return (
    <div className="rounded-md border p-3 space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="gap-1 text-xs">
          {r.kind === "SWAP" ? <Repeat2 className="h-3 w-3" /> : <ArrowLeftRight className="h-3 w-3" />}
          {r.kind === "SWAP" ? "Swap" : "Adjust"}
        </Badge>
        <span className="text-sm font-medium">{r.swapDate && r.swapDate !== r.date ? `${niceDate(r.date)} and ${niceDate(r.swapDate)}` : niceDate(r.date)}</span>
        <Badge variant="outline" className={cn("text-xs", lapsed ? "text-muted-foreground" : STATUS_CLASS[r.status])}>{lapsed ? "Not Answered" : STATUS_LABEL[r.status]}</Badge>
        {r.createdBy !== "FACULTY" && <span className="text-xs text-muted-foreground">Arranged by {r.createdByName}</span>}
      </div>
      {r.legs.map((l, i) => <p key={i} className="text-sm">{legText(l, r.swapDate && r.swapDate !== r.date ? (l.date ?? r.date) : undefined)}</p>)}
      {r.reason && <p className="text-xs text-muted-foreground">Reason: {r.reason}</p>}
      {r.declineReason && <p className="text-xs text-muted-foreground">Declined: {r.declineReason}</p>}
      {r.status === "CANCELLED" && <p className="text-xs text-muted-foreground">Cancelled by {r.cancelledByName}{r.cancelReason ? ` - ${r.cancelReason}` : ""}</p>}
      {actions && <div className="flex flex-wrap justify-end gap-2 pt-1">{actions}</div>}
    </div>
  );
}

// Adjustments an HOD arranged together (one faculty member, a day / week) share a batchId: shown as one card.
function groupByBatch(rows: Row[]): { batchId?: string; rows: Row[] }[] {
  const out: { batchId?: string; rows: Row[] }[] = [];
  const at = new Map<string, number>();
  for (const r of rows) {
    if (!r.batchId) { out.push({ rows: [r] }); continue; }
    const i = at.get(r.batchId);
    if (i == null) { at.set(r.batchId, out.length); out.push({ batchId: r.batchId, rows: [r] }); } else out[i].rows.push(r);
  }
  return out;
}

function GroupCard({ rows, canCancel, onCancelAll }: { rows: Row[]; canCancel: (r: Row) => boolean; onCancelAll: () => void }) {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const open = rows.filter(canCancel).length;
  const first = sorted[0].date;
  const last = sorted[sorted.length - 1].date;
  return (
    <div className="rounded-md border p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="gap-1 text-xs"><ArrowLeftRight className="h-3 w-3" />{rows.length} classes</Badge>
        <span className="text-sm font-medium">{rows[0].requesterName}</span>
        <span className="text-sm text-muted-foreground">{first === last ? niceDate(first) : `${niceDate(first)} - ${niceDate(last)}`}</span>
        <span className="text-xs text-muted-foreground">Arranged by {rows[0].createdByName}</span>
        {open > 0 && <Button variant="outline" size="sm" className="ml-auto" onClick={onCancelAll}>Cancel {open === rows.length ? "All" : `${open} Open`}</Button>}
      </div>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">Show each class</summary>
        <div className="mt-2 space-y-2">{sorted.map((r) => <RowCard key={r.id} r={r} />)}</div>
      </details>
    </div>
  );
}

export function ClassAdjustmentsPanel({ onAskedCount }: { onAskedCount?: (count: number) => void } = {}) {
  // "?adjust=<slotId>" (the early check-out popup's Adjust Class): open the form on today's period.
  const [presetSlotId] = useState(() => (typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("adjust") ?? ""));
  // "&for=<facultyId>" (Teachers Not Checked In, HOD / class in-charge): the period belongs to that colleague.
  const [presetForId] = useState(() => (typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("for") ?? ""));
  const [open, setOpen] = useState(() => !!presetSlotId);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [declineFor, setDeclineFor] = useState<Row | null>(null);
  const [cancelFor, setCancelFor] = useState<Row | null>(null);
  const [note, setNote] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  // Past records fetched with "Show More", a page at a time. Past dates can no longer change, so they are kept
  // across a refetch of the first page.
  const [older, setOlder] = useState<Partial<Record<ListName, { rows: Row[]; next: string | null }>>>({});
  const [loadingMore, setLoadingMore] = useState<ListName | null>(null);
  const [cancelGroupFor, setCancelGroupFor] = useState<{ batchId: string; rows: Row[] } | null>(null);

  const query = useQuery({
    queryKey: ["class-adjustments"],
    queryFn: async () => {
      const r = await fetch("/api/college/class-adjustments");
      if (!r.ok) throw new Error(await readError(r, "Unable to load class adjustments."));
      return (await r.json()) as ListResponse;
    },
  });
  const data = query.data ?? null;
  const loading = query.isLoading;
  const load = () => { void query.refetch(); };

  const today = istToday();
  const me = data?.myFacultyId ?? "";
  // Only what can still be answered; a request whose date has passed is listed below as Not Answered.
  const asked = (data?.mine ?? []).filter((r) => r.status === "PENDING" && r.counterpartFacultyId === me && !isLapsedRequest(r, today));
  const askedIds = new Set(asked.map((r) => r.id));
  const withOlder = (first: Row[], list: ListName) => {
    const seen = new Set(first.map((r) => r.id));
    return [...first, ...(older[list]?.rows ?? []).filter((r) => !seen.has(r.id))];
  };
  const nextOf = (list: ListName) => (older[list] ? older[list]!.next : list === "mine" ? data?.mineNext : data?.departmentNext) ?? null;
  async function showMore(list: ListName) {
    const before = nextOf(list);
    if (!before) return;
    setLoadingMore(list);
    try {
      const res = await fetch(`/api/college/class-adjustments?list=${list}&before=${encodeURIComponent(before)}`);
      if (!res.ok) throw new Error(await readError(res, "Unable to load older class adjustments."));
      const page = (await res.json()) as { rows: Row[]; next: string | null };
      setOlder((o) => ({ ...o, [list]: { rows: [...(o[list]?.rows ?? []), ...page.rows], next: page.next } }));
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setLoadingMore(null);
    }
  }
  const mine = withOlder(data?.mine ?? [], "mine").filter((r) => !askedIds.has(r.id));
  const deptOnly = withOlder(data?.department ?? [], "department").filter((r) => !r.facultyIds.includes(me));
  useEffect(() => { onAskedCount?.(asked.length); }, [asked.length, onAskedCount]);

  async function act(row: Row, action: "ACCEPT" | "DECLINE" | "CANCEL", reason?: string) {
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/college/class-adjustments/${row.id}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, reason }),
      });
      if (!res.ok) throw new Error(await readError(res, "Unable to update the class adjustment."));
      toast({ title: action === "ACCEPT" ? "Class adjustment accepted." : action === "DECLINE" ? "Class adjustment declined." : "Class adjustment cancelled." });
      setDeclineFor(null); setCancelFor(null); setNote("");
      load();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  async function cancelGroup(batchId: string, reason: string) {
    setBusyId(batchId);
    try {
      const res = await fetch("/api/college/class-adjustments/bulk/cancel", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batchId, reason }),
      });
      if (!res.ok) throw new Error(await readError(res, "Unable to cancel the class adjustments."));
      const d = (await res.json()) as { cancelled: string[]; skipped: { label: string; reason: string }[] };
      toast({ title: d.cancelled.length === 1 ? "Class adjustment cancelled." : `${d.cancelled.length} class adjustments cancelled.` });
      if (d.skipped.length) toast({ variant: "destructive", title: `${d.skipped.length} could not be cancelled: ${d.skipped[0].label} - ${d.skipped[0].reason}` });
      setCancelGroupFor(null); setNote("");
      load();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setBusyId(null);
    }
  }

  const deptGroups = groupByBatch(deptOnly);
  const canCancel = (r: Row) => (r.status === "PENDING" || r.status === "ACCEPTED") && (r.swapDate ?? r.date) >= today;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base">Adjust or Swap a Class</CardTitle>
          <p className="text-sm text-muted-foreground mt-1">
            Reassign a scheduled period to a colleague handling the same section, allowing them to teach their assigned subject, or exchange periods with them on the same day or on another day.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {data?.canArrange && data.departmentFaculty.some((f) => f.id !== data.myFacultyId) && (
            <Button size="sm" variant="outline" onClick={() => setBulkOpen(true)}><CalendarRange className="h-4 w-4 mr-1.5" />Arrange for a Day or Week</Button>
          )}
          <Button size="sm" onClick={() => setOpen(true)}><CalendarClock className="h-4 w-4 mr-1.5" />Adjust or Swap</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {query.error && !data ? <p className="text-sm text-destructive">{(query.error as Error).message}</p>
          : loading && !data ? <div className="h-20 rounded-lg border bg-muted/30 animate-pulse" /> : (
          <>
            {asked.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Requests for You</h3>
                {asked.map((r) => (
                  <RowCard key={r.id} r={r} actions={<>
                    <Button variant="outline" size="sm" disabled={busyId === r.id} onClick={() => { setNote(""); setDeclineFor(r); }}>Decline</Button>
                    <Button size="sm" loading={busyId === r.id} onClick={() => void act(r, "ACCEPT")}>Accept</Button>
                  </>} />
                ))}
              </section>
            )}
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">My Class Adjustments</h3>
              {mine.length === 0 ? <p className="text-sm text-muted-foreground">No class adjustments yet.</p> : mine.map((r) => (
                <RowCard key={r.id} r={r} actions={canCancel(r) ? (
                  <Button variant="outline" size="sm" disabled={busyId === r.id} onClick={() => { setNote(""); setCancelFor(r); }}>Cancel</Button>
                ) : undefined} />
              ))}
              {nextOf("mine") && <Button variant="outline" size="sm" loading={loadingMore === "mine"} onClick={() => void showMore("mine")}>Show More</Button>}
            </section>
            {data?.canArrange && (
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Department and Class Adjustments</h3>
                {deptOnly.length === 0 ? <p className="text-sm text-muted-foreground">No class adjustments in your department or class in the last 30 days.</p> : deptGroups.map((g) => (
                  g.batchId && g.rows.length > 1 ? (
                    <GroupCard key={g.batchId} rows={g.rows} canCancel={canCancel} onCancelAll={() => { setNote(""); setCancelGroupFor({ batchId: g.batchId!, rows: g.rows }); }} />
                  ) : g.rows.map((r) => (
                    <RowCard key={r.id} r={r} actions={canCancel(r) ? (
                      <Button variant="outline" size="sm" disabled={busyId === r.id} onClick={() => { setNote(""); setCancelFor(r); }}>Cancel</Button>
                    ) : undefined} />
                  ))
                ))}
                {nextOf("department") && <Button variant="outline" size="sm" loading={loadingMore === "department"} onClick={() => void showMore("department")}>Show More</Button>}
              </section>
            )}
          </>
        )}
      </CardContent>

      {open && data && (
        <AdjustDialog
          onClose={() => setOpen(false)}
          onDone={() => { setOpen(false); load(); }}
          myFacultyId={data.myFacultyId}
          departmentFaculty={data.canArrange ? data.departmentFaculty : []}
          initialSlotId={presetSlotId ?? ""}
          initialForId={presetForId}
        />
      )}

      {bulkOpen && data && (
        <HodBulkAdjustDialog
          faculty={data.departmentFaculty.filter((f) => f.id !== data.myFacultyId)}
          onClose={() => setBulkOpen(false)}
          onDone={() => { setBulkOpen(false); load(); }}
        />
      )}

      <Dialog open={!!cancelGroupFor} onOpenChange={(o) => { if (!o) setCancelGroupFor(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel Class Adjustments</DialogTitle>
            <DialogDescription>
              Every open class in this group goes back to its own faculty and everyone involved is told. A class with attendance already taken under it stays.
            </DialogDescription>
          </DialogHeader>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason (optional)" rows={3} maxLength={300} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelGroupFor(null)}>Close</Button>
            <Button variant="destructive" loading={!!cancelGroupFor && busyId === cancelGroupFor.batchId} onClick={() => { if (cancelGroupFor) void cancelGroup(cancelGroupFor.batchId, note); }}>Cancel Adjustments</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!declineFor || !!cancelFor} onOpenChange={(o) => { if (!o) { setDeclineFor(null); setCancelFor(null); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{declineFor ? "Decline Class Adjustment" : "Cancel Class Adjustment"}</DialogTitle>
            <DialogDescription>{declineFor ? "The colleague who asked is told." : "Everyone involved is told; the timetable period goes back to its own faculty."}</DialogDescription>
          </DialogHeader>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason (optional)" rows={3} maxLength={300} />
          <DialogFooter>
            <Button variant="outline" onClick={() => { setDeclineFor(null); setCancelFor(null); }}>Close</Button>
            <Button
              variant="destructive"
              loading={!!busyId}
              onClick={() => { const r = declineFor ?? cancelFor; if (r) void act(r, declineFor ? "DECLINE" : "CANCEL", note); }}
            >{declineFor ? "Decline" : "Cancel Adjustment"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function AdjustDialog({ onClose, onDone, myFacultyId, departmentFaculty, initialSlotId = "", initialForId = "" }: {
  onClose: () => void; onDone: () => void; myFacultyId: string; departmentFaculty: { id: string; name: string; department: string }[];
  /** Today's period to start on (the early check-out popup). */
  initialSlotId?: string;
  /** The colleague whose period it is (a period of someone else the HOD / class in-charge may arrange). */
  initialForId?: string;
}) {
  const today = istToday();
  const [forId, setForId] = useState(() => (initialForId && departmentFaculty.some((f) => f.id === initialForId) ? initialForId : myFacultyId));
  const [date, setDate] = useState(today);
  const [loaded, setLoaded] = useState<{ key: string; value: OptionsResponse } | null>(null);
  const [kind, setKind] = useState<"ADJUST" | "SWAP">("ADJUST");
  const [slotId, setSlotId] = useState(initialSlotId);
  const [toId, setToId] = useState("");
  const [toAssignmentId, setToAssignmentId] = useState("");
  const [swapSlotId, setSwapSlotId] = useState("");
  const [swapAssignmentId, setSwapAssignmentId] = useState("");
  // The period taken in return on ANOTHER day ("" = the same day as the period given).
  const [swapDate, setSwapDate] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const forOther = forId !== myFacultyId;

  const returnOn = kind === "SWAP" && swapDate && swapDate !== date ? swapDate : "";
  const key = `${date}|${forId}|${returnOn}`;
  const opts = loaded?.key === key ? loaded.value : null;
  const loading = !opts;
  useEffect(() => {
    let live = true;
    const fail = (message: string): OptionsResponse => ({ faculty: { id: forId, name: "" }, periods: [], noClassReason: null, error: message });
    fetch(`/api/college/class-adjustments/options?date=${date}${forOther ? `&facultyId=${encodeURIComponent(forId)}` : ""}${returnOn ? `&swapDate=${returnOn}` : ""}`)
      .then(async (r) => { const d = (await r.json()) as OptionsResponse; return r.ok ? d : fail(d.error ?? "Unable to load the periods."); })
      .catch(() => fail("Unable to load the periods. Check the connection and try again."))
      .then((d) => { if (live) setLoaded({ key: `${date}|${forId}|${returnOn}`, value: d }); });
    return () => { live = false; };
  }, [date, forId, forOther, returnOn]);

  const period = opts?.periods.find((p) => p.slotId === slotId) ?? null;
  const candidates = useMemo(() => (period?.candidates ?? []).filter((c) => kind === "ADJUST" || c.swaps.length > 0), [period, kind]);
  const cand = candidates.find((c) => c.facultyId === toId) ?? null;
  const swap = cand?.swaps.find((s) => s.slotId === swapSlotId) ?? null;

  function pickColleague(c: CandidateOption) {
    setToId(c.facultyId);
    setToAssignmentId(c.assignments.length === 1 ? c.assignments[0].id : "");
    setSwapSlotId(""); setSwapAssignmentId("");
  }
  function pickSwap(s: SwapOption) {
    setSwapSlotId(s.slotId);
    setSwapAssignmentId(s.myAssignments.length === 1 ? s.myAssignments[0].id : "");
  }

  // On two different days the colleague hands nothing back at the first period's time, so they must be free in it.
  const ready = !!period && !!cand && !!toAssignmentId && (kind === "ADJUST" ? !cand.busy : !!swap && !swap.blocked && !!swapAssignmentId && !(returnOn && cand.busy));

  async function submit() {
    setSaving(true);
    try {
      const res = await fetch("/api/college/class-adjustments", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, date, slotId, toFacultyId: toId, toAssignmentId, swapSlotId: kind === "SWAP" ? swapSlotId : undefined, swapAssignmentId: kind === "SWAP" ? swapAssignmentId : undefined, swapDate: kind === "SWAP" && returnOn ? returnOn : undefined, reason, forFacultyId: forOther ? forId : undefined }),
      });
      if (!res.ok) throw new Error(await readError(res, "Unable to save the class adjustment."));
      toast({ title: forOther ? "Class adjustment arranged." : "Request sent." });
      onDone();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Adjust or Swap a Class</DialogTitle>
          <DialogDescription>
            {forOther ? "In force at once. Both faculty are told." : "Your colleague accepts or declines. Once accepted, your HOD is told."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {departmentFaculty.length > 0 && (
            <div className="space-y-1.5">
              <Label>Faculty</Label>
              <PersonSearchSelect value={forId} placeholder="Select faculty"
                leading={[{ value: myFacultyId, label: "My own classes" }]}
                options={departmentFaculty.filter((f) => f.id !== myFacultyId).map((f) => ({ value: f.id, label: f.name }))}
                onValueChange={(v) => { if (!v) return; setForId(v); setSlotId(""); setToId(""); }} />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="adj-date">Date</Label>
              <Input id="adj-date" type="date" value={date} min={today} max={forOther ? undefined : addDays(today, 14)} onChange={(e) => { if (e.target.value) { setDate(e.target.value); setSlotId(""); setToId(""); } }} />
            </div>
            <div className="space-y-1.5">
              <Label>Type</Label>
              <div className="grid grid-cols-2 gap-1 rounded-md border p-1">
                {(["ADJUST", "SWAP"] as const).map((k) => (
                  <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setToId(""); setSwapSlotId(""); }}
                    className={cn("rounded-md py-1.5 text-sm", kind === k ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
                    {k === "ADJUST" ? "Adjust" : "Swap"}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {kind === "SWAP" && (
            <div className="space-y-1.5 rounded-md border p-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={swapDate !== ""} onChange={(e) => { setSwapDate(e.target.checked ? date : ""); setToId(""); setSwapSlotId(""); }} />
                Take the period in return on a different day
              </label>
              {swapDate !== "" && (
                <div className="space-y-1.5">
                  <Label htmlFor="adj-swap-date">Day of the Period Taken in Return</Label>
                  <Input id="adj-swap-date" type="date" value={swapDate} min={today} max={forOther ? undefined : addDays(today, 14)}
                    onChange={(e) => { if (e.target.value) { setSwapDate(e.target.value); setToId(""); setSwapSlotId(""); } }} />
                  <p className="text-xs text-muted-foreground">Each day is checked on its own, and both periods go together: if either one cannot go ahead, the request is refused or cancelled as a whole.</p>
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label>{forOther ? "Period" : "Your Period"}</Label>
            {loading ? <div className="h-16 rounded-md border bg-muted animate-shimmer" />
              : opts?.error ? <p className="text-sm text-destructive">{opts.error}</p>
              : opts?.noClassReason ? <p className="text-sm text-muted-foreground">No classes on this date: {opts.noClassReason}.</p>
              : !opts?.periods.length ? <p className="text-sm text-muted-foreground">No periods on the timetable for this date.</p>
              : (
                <div className="space-y-1.5">
                  {opts.periods.map((p) => (
                    <ChoiceRow key={p.slotId} selected={slotId === p.slotId} disabled={!!p.blocked}
                      onClick={() => { setSlotId(p.slotId); setToId(""); }}
                      title={`Period ${p.periodNumber} · ${p.subjectName}`}
                      detail={`${p.startTime} - ${p.endTime} · ${p.sectionName}`}
                      note={p.blocked ?? undefined} />
                  ))}
                </div>
              )}
          </div>

          {period && (
            <div className="space-y-1.5">
              <Label>{period.elective ? `Colleague For Elective ${period.elective.batch} (${period.sectionName})` : `Colleague Teaching ${period.sectionName}`}</Label>
              {period.elective && (
                <p className="text-xs text-muted-foreground">
                  An elective batch moves as one class for all its sections. The colleague marks attendance only, and an elective cannot be swapped.
                </p>
              )}
              {candidates.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {kind === "SWAP"
                    ? (opts?.swapNoClassReason ? `No classes on the return day: ${opts.swapNoClassReason}.`
                      : returnOn ? "No colleague teaching this section has a period on the return day in a section you teach."
                      : "No colleague teaching this section has a period that day in a section you teach.")
                    : "No other faculty teach this section."}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {candidates.map((c) => {
                    const disabled = (kind === "ADJUST" || !!returnOn) && !!c.busy;
                    return (
                      <ChoiceRow key={c.facultyId} selected={toId === c.facultyId} disabled={disabled} onClick={() => pickColleague(c)}
                        title={c.name}
                        detail={c.assignments.map((a) => a.subjectName).join(", ")}
                        note={kind === "ADJUST" || returnOn ? (c.busy ?? "Free at this time") : undefined}
                        noteTone={c.busy ? "muted" : "ok"} />
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {cand && cand.assignments.length > 1 && (
            <div className="space-y-1.5">
              <Label>Subject {cand.name} Will Teach</Label>
              <Select value={toAssignmentId} onValueChange={setToAssignmentId}>
                <SelectTrigger><SelectValue placeholder="Select a subject" /></SelectTrigger>
                <SelectContent>{cand.assignments.map((a) => <SelectItem key={a.id} value={a.id}>{a.subjectName}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}

          {cand && kind === "SWAP" && (
            <div className="space-y-1.5">
              <Label>{forOther ? "Period Taken in Return" : "Their Period You Take in Return"}{returnOn ? ` (${niceDate(returnOn)})` : ""}</Label>
              <div className="space-y-1.5">
                {cand.swaps.map((s) => (
                  <ChoiceRow key={s.slotId} selected={swapSlotId === s.slotId} disabled={!!s.blocked} onClick={() => pickSwap(s)}
                    title={`Period ${s.periodNumber} · ${s.subjectName}`}
                    detail={`${s.startTime} - ${s.endTime} · ${s.sectionName}`}
                    note={s.blocked ?? undefined} />
                ))}
              </div>
            </div>
          )}

          {swap && swap.myAssignments.length > 1 && (
            <div className="space-y-1.5">
              <Label>Subject Taught in Return</Label>
              <Select value={swapAssignmentId} onValueChange={setSwapAssignmentId}>
                <SelectTrigger><SelectValue placeholder="Select a subject" /></SelectTrigger>
                <SelectContent>{swap.myAssignments.map((a) => <SelectItem key={a.id} value={a.id}>{a.subjectName}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="adj-reason">Reason</Label>
            <Textarea id="adj-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={300} placeholder="Optional" />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button disabled={!ready} loading={saving} onClick={() => void submit()}>{forOther ? "Arrange" : "Send Request"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
