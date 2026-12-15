"use client";

import { useCallback, useEffect, useState } from "react";
import { GraduationCap, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { DAY_LABELS, type DayOfWeek } from "@/types";
import { dmy } from "@/lib/utils";
import type { CrtAttendanceRow, CrtView } from "@/lib/crt/server";

const URL_ = "/api/college/crt";
type Person = { markerType: "FACULTY" | "STAFF"; markerId: string; name: string; department: string; employeeId: string };

async function call<T>(init?: RequestInit, query = ""): Promise<T> {
  const res = await fetch(`${URL_}${query}`, init);
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to complete the request.");
  return json;
}
const send = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// Timetable editor > CRT. Campus Recruitment Training runs on top of a period that already has a subject: someone else
// (faculty or supporting staff) takes the attendance, with the topic "CRT". By default that attendance also counts as
// the subject's attendance for the period; the HOD / Timetable Incharge can instead record it separately, and choose
// whether the subject faculty's teaching load drops for the period.
export function CrtPeriodsButton({ sectionId, days, periods, onChanged }: {
  sectionId: string; days: DayOfWeek[]; periods: number[]; onChanged: () => void;
}) {
  const [view, setView] = useState<CrtView | null>(null);
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [person, setPerson] = useState<Person | null>(null);
  const [counts, setCounts] = useState(true);
  const [replacesLoad, setReplacesLoad] = useState(false);
  const [replacesCell, setReplacesCell] = useState(false);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [att, setAtt] = useState<CrtAttendanceRow[] | null>(null);
  const [attDays, setAttDays] = useState(14);

  const load = useCallback(async () => {
    try { setView((await call<{ view: CrtView | null }>(undefined, `?sectionId=${encodeURIComponent(sectionId)}`)).view); }
    catch { setView(null); }
  }, [sectionId]);
  useEffect(() => { void load(); }, [load]);

  // What was marked in the CRT periods lately (loaded while the dialog is open).
  const loadAttendance = useCallback(async () => {
    try { setAtt((await call<{ rows: CrtAttendanceRow[] }>(undefined, `?sectionId=${encodeURIComponent(sectionId)}&attendance=1&days=${attDays}`)).rows); }
    catch { setAtt(null); }
  }, [sectionId, attDays]);
  useEffect(() => { if (open) void loadAttendance(); }, [open, loadAttendance]);

  // Search faculty and supporting staff as the name is typed.
  useEffect(() => {
    if (person || query.trim().length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      call<{ people: Person[] }>(undefined, `?sectionId=${encodeURIComponent(sectionId)}&people=1&q=${encodeURIComponent(query.trim())}`)
        .then((r) => { if (live) setPeople(r.people); }).catch(() => { if (live) setPeople([]); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [sectionId, query, person]);

  const shown = person || query.trim().length < 2 ? [] : people;
  const fail = (err: unknown) => toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to complete the request." });
  const taken = new Set((view?.items ?? []).filter((i) => i.day === day).map((i) => i.periodNumber));
  const toggle = (p: number) => setPicked((l) => (l.includes(p) ? l.filter((x) => x !== p) : [...l, p]));
  const canAdd = !!day && picked.length > 0 && !!person && !(fromDate && toDate && fromDate > toDate);

  async function add() {
    if (!person) return;
    setBusy(true);
    try {
      await call(send("POST", {
        sectionId, day, periodNumbers: picked, markerType: person.markerType, markerId: person.markerId,
        countsForSubject: counts, replacesSubjectLoad: replacesLoad, replacesInTimetable: replacesCell, fromDate: fromDate || undefined, toDate: toDate || undefined,
      }));
      toast({ variant: "success", title: picked.length > 1 ? "CRT periods added." : "CRT period added." });
      setDay(""); setPicked([]); setPerson(null); setQuery(""); setCounts(true); setReplacesLoad(false); setReplacesCell(false); setFromDate(""); setToDate("");
      await load(); onChanged();
    } catch (err) { fail(err); } finally { setBusy(false); }
  }
  async function remove(itemId: string) {
    setBusy(true);
    try { await call(send("DELETE", { sectionId, itemId })); toast({ title: "CRT period removed." }); await load(); onChanged(); }
    catch (err) { fail(err); } finally { setBusy(false); }
  }

  const count = view?.items.length ?? 0;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => { setOpen(true); void load(); }}>
        <GraduationCap className="h-4 w-4 mr-1.5" />CRT{count ? ` (${count})` : ""}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>CRT Periods</DialogTitle>
            <DialogDescription>
              Campus Recruitment Training runs in a period that already has a subject. The person you choose takes attendance in that period
              with the topic CRT.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label>CRT periods of this section</Label>
            {count === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : (
              <ul className="divide-y rounded-md border text-sm">
                {view!.items.map((i) => (
                  <li key={i.id} className="flex items-start justify-between gap-2 px-3 py-2">
                    <div className="space-y-0.5">
                      <p className="font-medium">{DAY_LABELS[i.day as DayOfWeek] ?? i.day}, Period {i.periodNumber} - {i.markerName}{i.markerType === "STAFF" ? " (Supporting Staff)" : ""}</p>
                      <p className="text-muted-foreground">
                        {i.host ? `Over ${i.host.subjectName}${i.host.facultyName ? ` (${i.host.facultyName})` : ""}` : i.hostIssue === "SEVERAL" ? "Over several subjects (CRT is recorded on its own)" : "The subject in this period was removed"}
                        {" · "}{i.countsForSubject ? "Counts for the subject" : "Recorded separately"}
                        {i.replacesInTimetable ? " · Subject replaced in the timetable" : ""}
                        {i.replacesSubjectLoad ? " · Subject load reduced" : ""}
                        {i.fromDate || i.toDate ? ` · ${i.fromDate ? dmy(i.fromDate) : "Start"} to ${i.toDate ? dmy(i.toDate) : "end of semester"}` : ""}
                      </p>
                    </div>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove(i.id)} aria-label="Remove this CRT period"><Trash2 className="h-4 w-4" /></Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {count > 0 && (
            <div className="space-y-2 border-t pt-3">
              <div className="flex items-center justify-between">
                <Label>Attendance in CRT periods</Label>
                <Select value={String(attDays)} onValueChange={(v) => setAttDays(Number(v))}>
                  <SelectTrigger className="h-8 w-36"><SelectValue /></SelectTrigger>
                  <SelectContent>{[7, 14, 30, 60].map((n) => <SelectItem key={n} value={String(n)}>{`Last ${n} days`}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              {att === null ? <p className="text-sm text-muted-foreground">Unable to load the attendance.</p>
                : att.length === 0 ? <p className="text-sm text-muted-foreground">No CRT period has fallen in these days.</p> : (
                <ul className="divide-y rounded-md border text-sm">
                  {att.map((r) => (
                    <li key={`${r.itemId}${r.date}`} className="space-y-0.5 px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">{dmy(r.date)} · Period {r.periodNumber} · {r.markerName}</span>
                        <span className={
                          r.status === "SUBMITTED" ? "text-green-700" : r.status === "NOT_MARKED" ? "text-red-700" : r.status === "DRAFT" ? "text-amber-700" : "text-muted-foreground"
                        }>
                          {r.status === "SUBMITTED" ? `${r.presentCount} of ${r.totalStudents} present`
                            : r.status === "NOT_MARKED" ? "Not marked" : r.status === "DRAFT" ? "Started, not submitted" : `No class - ${r.noClassReason}`}
                        </span>
                      </div>
                      {r.status === "SUBMITTED" && (
                        <p className="text-muted-foreground">
                          {r.mirrored ? "Counted as the subject's attendance." : r.countsForSubject ? (r.mirrorNote ?? "Recorded on its own.") : "Recorded separately from the subject."}
                          {r.absentees && r.absentees.length > 0 ? ` Absent: ${r.absentees.slice(0, 8).join(", ")}${r.absentees.length > 8 ? ` and ${r.absentees.length - 8} more` : ""}.` : ""}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted-foreground">To correct a counted period, use Edit Attendance on the subject. CRT marks that were copied there are the subject&apos;s attendance.</p>
            </div>
          )}

          <div className="space-y-3 border-t pt-3">
            <Label>Add a CRT period</Label>
            <Select value={day} onValueChange={(v) => { setDay(v); setPicked([]); }}>
              <SelectTrigger className="w-40"><SelectValue placeholder="Day" /></SelectTrigger>
              <SelectContent>{days.map((d) => <SelectItem key={d} value={d}>{DAY_LABELS[d]}</SelectItem>)}</SelectContent>
            </Select>
            {day && (
              <div className="space-y-1">
                <p className="text-sm text-muted-foreground">Periods (select one or more)</p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Periods">
                  {periods.map((p) => (
                    <Button key={p} type="button" size="sm" variant={picked.includes(p) ? "default" : "outline"} aria-pressed={picked.includes(p)}
                      disabled={taken.has(p)} title={taken.has(p) ? "This period already has CRT." : undefined} onClick={() => toggle(p)}>
                      {`Period ${p}`}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <Label htmlFor="crt-person">Takes CRT attendance</Label>
              {person ? (
                <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                  <span>{person.name}{person.markerType === "STAFF" ? " (Supporting Staff)" : ""}{person.department ? ` - ${person.department}` : ""}</span>
                  <Button size="sm" variant="ghost" onClick={() => { setPerson(null); setQuery(""); }}>Change</Button>
                </div>
              ) : (
                <>
                  <Input id="crt-person" placeholder="Type a name or Employee ID" value={query} onChange={(e) => setQuery(e.target.value)} />
                  {shown.length > 0 && (
                    <ul className="max-h-40 overflow-y-auto divide-y rounded-md border text-sm">
                      {shown.map((p) => (
                        <li key={`${p.markerType}${p.markerId}`}>
                          <button type="button" className="w-full px-3 py-2 text-left hover:bg-muted" onClick={() => { setPerson(p); setPeople([]); }}>
                            {p.name}{p.markerType === "STAFF" ? " (Supporting Staff)" : ""}<span className="text-muted-foreground">{p.department ? ` - ${p.department}` : ""}{p.employeeId ? ` - ${p.employeeId}` : ""}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {query.trim().length >= 2 && shown.length === 0 && <p className="text-xs text-muted-foreground">No one found. They need a login to take attendance.</p>}
                </>
              )}
            </div>

            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={counts} onChange={(e) => setCounts(e.target.checked)} />
              <span>CRT attendance also counts as the subject&apos;s attendance for this period. Clear this to record CRT separately.</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={replacesLoad} onChange={(e) => setReplacesLoad(e.target.checked)} />
              <span>Reduce the subject faculty&apos;s weekly load by one for each period.</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={replacesCell} onChange={(e) => setReplacesCell(e.target.checked)} />
              <span>Replace the subject in the timetable. The period shows only CRT, and the subject faculty does not get it in Mark Attendance.</span>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label htmlFor="crt-from">From (optional)</Label><Input id="crt-from" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="crt-to">To (optional)</Label><Input id="crt-to" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} /></div>
            </div>
            {fromDate && toDate && fromDate > toDate && <p className="text-sm text-red-700">The end date cannot be before the start date.</p>}

            <div className="flex justify-end">
              <Button size="sm" onClick={() => void add()} disabled={busy || !canAdd}>{busy ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : null}{picked.length > 1 ? `Add ${picked.length} CRT Periods` : "Add CRT Period"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
