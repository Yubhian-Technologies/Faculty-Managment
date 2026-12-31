"use client";

import { useCallback, useEffect, useState } from "react";
import { GraduationCap, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Check, ChevronsUpDown } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { DAY_LABELS, type DayOfWeek } from "@/types";
import { cn, dmy } from "@/lib/utils";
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

// Timetable editor > CRT. Campus Recruitment Training runs in a period of the section - on top of its subject, or in an
// empty period: one or more faculty (or supporting staff) handle it and take the attendance. In an empty period CRT is a
// subject of its own for the students; over a subject, by default that
// attendance also counts as the subject's attendance for the period; the HOD / Timetable Incharge
// can instead record it separately, choose whether the subject faculty's teaching load drops for the period, and
// whether the CRT period appears in the CRT faculty member's own Teaching Assignments.
export function CrtPeriodsButton({ sectionId, days, periods, onChanged }: {
  sectionId: string; days: DayOfWeek[]; periods: number[]; onChanged: () => void;
}) {
  const [view, setView] = useState<CrtView | null>(null);
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [query, setQuery] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [people, setPeople] = useState<Person[]>([]);
  const [chosen, setChosen] = useState<Person[]>([]);
  const [counts, setCounts] = useState(true);
  const [replacesLoad, setReplacesLoad] = useState(false);
  const [replacesCell, setReplacesCell] = useState(false);
  const [inLoad, setInLoad] = useState(false);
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

  // Everyone who can take CRT attendance (faculty + supporting staff with a login), loaded once when the dialog opens.
  useEffect(() => {
    if (!open) return;
    let live = true;
    call<{ people: Person[] }>(undefined, `?sectionId=${encodeURIComponent(sectionId)}&people=1`)
      .then((r) => { if (live) setPeople(r.people); }).catch(() => { if (live) setPeople([]); });
    return () => { live = false; };
  }, [open, sectionId]);

  const needle = query.trim().toLowerCase();
  const shown = needle ? people.filter((p) => p.name.toLowerCase().includes(needle) || p.employeeId.toLowerCase().includes(needle)) : people;
  const fail = (err: unknown) => toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to complete the request." });
  const toggle = (p: number) => setPicked((l) => (l.includes(p) ? l.filter((x) => x !== p) : [...l, p]));
  // The two subject questions matter only where a subject is placed; an empty period has none to count for or replace.
  const subjectCells = new Set(view?.subjectCells ?? []);
  const hasSubject = picked.some((p) => subjectCells.has(`${day}_${p}`));
  const canAdd = !!day && picked.length > 0 && chosen.length > 0 && !(fromDate && toDate && fromDate > toDate);

  const isChosen = (p: Person) => chosen.some((c) => c.markerType === p.markerType && c.markerId === p.markerId);
  const toggleChosen = (p: Person) => setChosen((l) => (isChosen(p) ? l.filter((c) => !(c.markerType === p.markerType && c.markerId === p.markerId)) : [...l, p]));
  const anyFaculty = chosen.some((c) => c.markerType === "FACULTY");
  const onlyStaff = chosen.length > 0 && !anyFaculty;

  async function add() {
    if (chosen.length === 0) return;
    setBusy(true);
    try {
      await call(send("POST", {
        sectionId, day, periodNumbers: picked, markers: chosen.map((c) => ({ markerType: c.markerType, markerId: c.markerId })),
        countsForSubject: hasSubject ? counts : false, replacesSubjectLoad: hasSubject ? replacesLoad : false, replacesInTimetable: hasSubject ? replacesCell : false, inTeachingLoad: inLoad && anyFaculty,
        fromDate: fromDate || undefined, toDate: toDate || undefined,
      }));
      toast({ variant: "success", title: picked.length > 1 || chosen.length > 1 ? "CRT periods assigned." : "CRT period assigned." });
      setDay(""); setPicked([]); setChosen([]); setQuery(""); setCounts(true); setReplacesLoad(false); setReplacesCell(false); setInLoad(false); setFromDate(""); setToDate("");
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
              Campus Recruitment Training can run in any period, with or without a subject. Assign one or more faculty to handle it; in a period with no subject, CRT is recorded as a subject of its own.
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
                        {i.host ? `Over ${i.host.subjectName}${i.host.facultyName ? ` (${i.host.facultyName})` : ""}` : i.hostIssue === "SEVERAL" ? "Over several subjects (CRT is recorded on its own)" : "No subject in this period (CRT is a subject of its own)"}
                        {" · "}{i.host ? (i.countsForSubject ? "Counts for the subject" : "Recorded separately") : "Recorded on its own"}
                        {i.replacesInTimetable && i.host ? " · Subject replaced in the timetable" : ""}
                        {i.replacesSubjectLoad && i.host ? " · Subject load reduced" : ""}
                        {i.inTeachingLoad ? " · In teaching assignments" : ""}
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
            <Label>Assign CRT Period</Label>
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
                      onClick={() => toggle(p)}>
                      {`Period ${p}`}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <Label htmlFor="crt-person">Faculty Handling CRT</Label>
              <Popover open={pickerOpen} onOpenChange={(o) => { setPickerOpen(o); if (!o) setQuery(""); }}>
                <PopoverTrigger asChild>
                  <Button id="crt-person" type="button" variant="outline" role="combobox" aria-expanded={pickerOpen} className="w-full justify-between font-normal">
                    <span className={cn("truncate", chosen.length === 0 && "text-muted-foreground")}>
                      {chosen.length === 0 ? "Select faculty" : chosen.length === 1 ? `${chosen[0].name}${chosen[0].markerType === "STAFF" ? " (Supporting Staff)" : ""}${chosen[0].employeeId ? ` (${chosen[0].employeeId})` : ""}` : `${chosen.length} faculty selected`}
                    </span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                  <Command shouldFilter={false}>
                    <CommandInput placeholder="Search by name or Employee ID…" value={query} onValueChange={setQuery} autoFocus />
                    <CommandList className="max-h-64">
                      <CommandEmpty>{people.length === 0 ? "No one available. They need a login to take attendance." : "No match."}</CommandEmpty>
                      {shown.map((p) => (
                        <CommandItem key={`${p.markerType}${p.markerId}`} value={`${p.markerType}${p.markerId}`} onSelect={() => toggleChosen(p)}>
                          <Check className={cn("mr-2 h-4 w-4 shrink-0", isChosen(p) ? "opacity-100" : "opacity-0")} />
                          <span className="flex-1 truncate">{p.name}{p.markerType === "STAFF" ? " (Supporting Staff)" : ""}</span>
                          {p.employeeId && <span className="ml-3 shrink-0 text-xs text-muted-foreground">{p.employeeId}</span>}
                        </CommandItem>
                      ))}
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>

            {hasSubject && (<>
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
            </>)}
            <label className={`flex items-start gap-2 text-sm ${onlyStaff ? "opacity-60" : ""}`}>
              <input type="checkbox" className="mt-0.5" checked={inLoad && !onlyStaff} disabled={onlyStaff} onChange={(e) => setInLoad(e.target.checked)} />
              <span>
                Add to the faculty member&apos;s Teaching Assignments (1 hour a week).
                {onlyStaff ? " Not available for supporting staff." : ""}
              </span>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label htmlFor="crt-from">From (optional)</Label><Input id="crt-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="crt-to">To (optional)</Label><Input id="crt-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} /></div>
            </div>
            {fromDate && toDate && fromDate > toDate && <p className="text-sm text-red-700">The end date cannot be before the start date.</p>}

            <div className="flex justify-end">
              <Button size="sm" onClick={() => void add()} disabled={busy || !canAdd}>{busy ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : null}{picked.length > 1 ? `Assign ${picked.length} CRT Periods` : "Assign CRT Period"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
