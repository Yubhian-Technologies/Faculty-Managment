"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Briefcase, History, Pencil, Plus, Search, UserMinus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { formatDateTime } from "@/lib/utils";
import { DESIGNATION_LABELS, type Designation } from "@/types";
import type { Blocker, OfficeOnlyHistoryEntry, OfficeOnlyMark } from "@/lib/faculty/officeOnly";

interface Today { status: string | null; checkIn: string | null; checkOut: string | null; source: string | null; late: boolean; leave: string | null }
interface Person { id: string; name: string; department: string; designation: string; employeeId: string; uid: string | null; mark: OfficeOnlyMark; history: OfficeOnlyHistoryEntry[]; today: Today | null }
interface Candidate { id: string; name: string; department: string; designation: string; employeeId: string }
interface Cards { total: number; present: number; notIn: number; onLeave: number; late: number; noLogin: number }

const designationLabel = (d: string) => DESIGNATION_LABELS[d as Designation] ?? d;

// College Office > Faculty > Office-Only Faculty (lib/faculty/officeOnly.ts): who is Office-Only, today's attendance,
// mark / unmark (refused while they hold academic work - the list of what to move is shown), manual attendance.
export function OfficeOnlyFacultyPage() {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [cards, setCards] = useState<Cards | null>(null);
  const [today, setToday] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [marking, setMarking] = useState(false);
  const [unmarking, setUnmarking] = useState<Person | null>(null);
  const [historyOf, setHistoryOf] = useState<Person | null>(null);
  const [attendanceFor, setAttendanceFor] = useState<Person | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/college/faculty/office-only", { cache: "no-store" })
      .then(async (res) => {
        const d = (await res.json()) as { people?: Person[]; candidates?: Candidate[]; cards?: Cards; today?: string; error?: string };
        if (!res.ok) throw new Error(d.error ?? "Unable to load Office-Only Faculty.");
        if (cancelled) return;
        setPeople(d.people ?? []); setCandidates(d.candidates ?? []); setCards(d.cards ?? null); setToday(d.today ?? "");
      })
      .catch((e: unknown) => { if (!cancelled) { setPeople([]); toast({ variant: "destructive", title: (e as Error).message }); } });
    return () => { cancelled = true; };
  }, [reloadKey]);
  const reload = () => setReloadKey((k) => k + 1);

  const stat = (label: string, value: number | undefined, tone = "") => (
    <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className={`text-2xl font-semibold ${tone}`}>{value ?? "-"}</p></CardContent></Card>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Office-Only Faculty"
        description="Faculty who work only in the office. They keep their department and salary, but are left out of timetables, adjustments, substitutes, counselling, invigilation and Mid papers. Their leave goes to the Principal."
        actions={<Button onClick={() => setMarking(true)}><Plus className="h-4 w-4 mr-1" />Mark Office-Only</Button>}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {stat("Office-Only Faculty", cards?.total)}
        {stat("Present Today", cards?.present, "text-emerald-700 dark:text-emerald-400")}
        {stat("Not Checked In", cards?.notIn, "text-amber-700 dark:text-amber-400")}
        {stat("On Leave Today", cards?.onLeave)}
        {stat("Late Today", cards?.late, "text-red-700 dark:text-red-400")}
      </div>

      {people === null ? (
        <div className="h-40 animate-pulse rounded-lg border bg-muted/30" />
      ) : people.length === 0 ? (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">
          <Briefcase className="mx-auto mb-2 h-7 w-7 text-muted-foreground/60" />
          No Office-Only Faculty. Use Mark Office-Only for a faculty member who works only in the office.
        </CardContent></Card>
      ) : (
        <Card className="overflow-hidden"><div className="divide-y">
          {people.map((p) => {
            const t = p.today;
            const status = t?.leave === "FULL" || t?.status === "ON_LEAVE" ? "On Leave"
              : t?.checkIn ? `In ${t.checkIn}${t.checkOut ? ` · Out ${t.checkOut}` : ""}${t.source === "MANUAL" ? " (Manual)" : ""}`
                : t?.status === "PRESENT" ? `Present${t.source === "MANUAL" ? " (Manual)" : ""}` : p.uid ? "Not checked in" : "No login";
            return (
              <div key={p.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium">{p.name} <span className="text-xs font-normal text-muted-foreground">{p.employeeId}</span></p>
                  <p className="text-xs text-muted-foreground">{designationLabel(p.designation)} · {p.department}</p>
                  <p className="text-sm">
                    {status}
                    {t?.late && <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800 dark:bg-red-950 dark:text-red-300">Late</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">{p.mark.reason} · marked by {p.mark.byName}, {formatDateTime(new Date(p.mark.at))}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {p.uid && <Button size="sm" variant="outline" onClick={() => setAttendanceFor(p)}><Pencil className="h-3.5 w-3.5 mr-1" />Mark Attendance</Button>}
                  <Button size="sm" variant="ghost" onClick={() => setHistoryOf(p)}><History className="h-3.5 w-3.5 mr-1" />History</Button>
                  <Button size="sm" variant="outline" onClick={() => setUnmarking(p)}><UserMinus className="h-3.5 w-3.5 mr-1" />Unmark</Button>
                </div>
              </div>
            );
          })}
        </div></Card>
      )}

      <MarkDialog open={marking} onOpenChange={setMarking} candidates={candidates} onDone={reload} />
      <UnmarkDialog person={unmarking} onClose={() => setUnmarking(null)} onDone={reload} />
      <ManualAttendanceDialog person={attendanceFor} today={today} onClose={() => setAttendanceFor(null)} onDone={reload} />
      <Dialog open={!!historyOf} onOpenChange={(o) => { if (!o) setHistoryOf(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>History - {historyOf?.name}</DialogTitle></DialogHeader>
          <ul className="space-y-2 text-sm">
            {[...(historyOf?.history ?? [])].reverse().map((h, i) => (
              <li key={i}>
                <p className="font-medium">{h.action === "MARKED" ? "Marked Office-Only" : "Unmarked"} by {h.byName}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(new Date(h.at))} · {h.reason}</p>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MarkDialog({ open, onOpenChange, candidates, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; candidates: Candidate[]; onDone: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        {open && <MarkForm candidates={candidates} onCancel={() => onOpenChange(false)} onDone={() => { onOpenChange(false); onDone(); }} />}
      </DialogContent>
    </Dialog>
  );
}

function MarkForm({ candidates, onCancel, onDone }: { candidates: Candidate[]; onCancel: () => void; onDone: () => void }) {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Candidate | null>(null);
  const [reason, setReason] = useState("");
  const [blockers, setBlockers] = useState<Blocker[] | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return candidates.filter((c) => !q || c.name.toLowerCase().includes(q) || c.department.toLowerCase().includes(q) || c.employeeId.toLowerCase().includes(q)).slice(0, 50);
  }, [candidates, search]);

  async function pick(c: Candidate) {
    setPicked(c); setBlockers(null); setBusy(true);
    try {
      const res = await fetch("/api/college/faculty/office-only", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ facultyId: c.id, action: "MARK", dryRun: true }) });
      const d = (await res.json()) as { blockers?: Blocker[]; error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to check this faculty member.");
      setBlockers(d.blockers ?? []);
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
      setPicked(null);
    } finally { setBusy(false); }
  }

  async function save() {
    if (!picked) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/faculty/office-only", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ facultyId: picked.id, action: "MARK", reason }) });
      const d = (await res.json()) as { blockers?: Blocker[]; error?: string };
      if (!res.ok) { if (d.blockers) setBlockers(d.blockers); throw new Error(d.error ?? "Unable to mark Office-Only."); }
      toast({ title: `${picked.name} marked Office-Only.` });
      onDone();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally { setBusy(false); }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Mark Office-Only</DialogTitle>
        <DialogDescription>They keep their department and salary. Anything that still ties them to classes must be moved by their HOD first.</DialogDescription>
      </DialogHeader>
      {!picked ? (
        <div className="space-y-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="pl-8" placeholder="Search by name, Employee ID or department" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="max-h-72 overflow-y-auto rounded-md border">
            {shown.length === 0 ? <p className="p-3 text-sm text-muted-foreground">No one found.</p> : shown.map((c) => (
              <button key={c.id} type="button" onClick={() => void pick(c)} className="flex w-full items-center justify-between gap-2 border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted/50">
                <span className="min-w-0 truncate">{c.name} <span className="text-xs text-muted-foreground">{c.employeeId}</span></span>
                <span className="shrink-0 text-xs text-muted-foreground">{c.department}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm font-medium">{picked.name} <span className="font-normal text-muted-foreground">· {designationLabel(picked.designation)} · {picked.department}</span></p>
          {blockers === null ? <p className="text-sm text-muted-foreground">Checking...</p> : blockers.length > 0 ? (
            <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="h-4 w-4" />Still has academic work - ask the HOD to move these first:</p>
              <ul className="list-disc space-y-0.5 pl-5 text-xs">{blockers.map((b, i) => <li key={i}>{b.label}: {b.detail}</li>)}</ul>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="oo-reason">Reason</Label>
              <Textarea id="oo-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: posted to the Administrative Office" />
            </div>
          )}
        </div>
      )}
      <DialogFooter className="gap-2">
        {picked && <Button variant="outline" onClick={() => { setPicked(null); setBlockers(null); }}>Back</Button>}
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
        {picked && blockers?.length === 0 && <Button onClick={() => void save()} loading={busy} disabled={!reason.trim()}>Mark Office-Only</Button>}
      </DialogFooter>
    </>
  );
}

function UnmarkDialog({ person, onClose, onDone }: { person: Person | null; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!person) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/faculty/office-only", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ facultyId: person.id, action: "UNMARK", reason }) });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to unmark.");
      toast({ title: `${person.name} is no longer Office-Only.` });
      setReason(""); onClose(); onDone();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally { setBusy(false); }
  }
  return (
    <Dialog open={!!person} onOpenChange={(o) => { if (!o) { setReason(""); onClose(); } }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Unmark - {person?.name}</DialogTitle>
          <DialogDescription>They appear again in their HOD&apos;s lists and can be given classes. Nothing earlier is restored automatically.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="oo-unmark">Reason</Label>
          <Textarea id="oo-unmark" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void save()} loading={busy} disabled={!reason.trim()}>Unmark</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ManualAttendanceDialog({ person, today, onClose, onDone }: { person: Person | null; today: string; onClose: () => void; onDone: () => void }) {
  return (
    <Dialog open={!!person} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        {person && <ManualAttendanceForm key={person.id} person={person} today={today} onClose={onClose} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function ManualAttendanceForm({ person, today, onClose, onDone }: { person: Person; today: string; onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState(today);
  const [checkIn, setCheckIn] = useState(person.today?.checkIn ?? "");
  const [checkOut, setCheckOut] = useState(person.today?.checkOut ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/college/attendance/manual", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ facultyId: person.uid, date, ...(checkIn ? { checkIn } : {}), ...(checkOut ? { checkOut } : {}), reason }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to mark attendance.");
      toast({ title: "Attendance saved." });
      onClose(); onDone();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally { setBusy(false); }
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>Mark Attendance - {person.name}</DialogTitle>
        <DialogDescription>Saved as a manual entry with your reason (current 26th to 25th correction cycle). Their own face / phone check-in is the usual way.</DialogDescription>
      </DialogHeader>
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="oo-date">Date</Label>
          <Input id="oo-date" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label htmlFor="oo-in">Check In</Label><Input id="oo-in" type="time" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="oo-out">Check Out</Label><Input id="oo-out" type="time" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} /></div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="oo-mreason">Reason</Label>
          <Textarea id="oo-mreason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: face scan not working" />
        </div>
      </div>
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void save()} loading={busy} disabled={!date || (!checkIn && !checkOut) || !reason.trim()}>Save</Button>
      </DialogFooter>
    </>
  );
}
