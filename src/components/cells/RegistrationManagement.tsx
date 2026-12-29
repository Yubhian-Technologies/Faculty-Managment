"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Download, MessageSquare, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { toast } from "@/hooks/useToast";
import { plainText } from "@/lib/cells/richText";
import { ATTENDANCE_STATUSES, AUTO_FIELDS, attendanceOf, attendanceSummary, isBlock, istNowKey, type AttendanceStatus, type EventSlot, type Registration } from "@/lib/cells/registration";
import type { FormView } from "@/lib/cells/registrationService";
import { dmy, exportToCSV, formatDateTime } from "@/lib/utils";
import { assignSlot, fetchRegistrations, saveAttendance, saveSlots, setFormClosed } from "./api";
import { slotCounts, slotOf } from "@/lib/cells/slots";

// Registration management for the coordinator who raised the event and the cell's Faculty Head: how full it is, who registered,
// attendance from the event's start (Present / Late / Absent, who marked it and when, one by one or in bulk, still open once the
// event is over), Excel-ready CSVs, and closing (or reopening) registration early.

const ALL = "__ALL__";
type StatusFilter = AttendanceStatus | "NOT_MARKED";
const STATUS_LABEL: Record<AttendanceStatus, string> = { PRESENT: "Present", LATE: "Late", ABSENT: "Absent" };
const statusText = (r: Registration) => { const a = attendanceOf(r); return a ? STATUS_LABEL[a.status] : "Not Marked"; };
// The same switch colours as the class attendance sheet: blue = Present, red = Absent; Late is amber, not marked yet is neutral.
const SWITCH: Record<AttendanceStatus, string> = {
  PRESENT: "data-[state=checked]:bg-blue-600 data-[state=unchecked]:bg-blue-600",
  LATE: "data-[state=checked]:bg-amber-500 data-[state=unchecked]:bg-amber-500",
  ABSENT: "data-[state=checked]:bg-red-600 data-[state=unchecked]:bg-red-600",
};
const STATUS_TEXT: Record<AttendanceStatus, string> = { PRESENT: "text-blue-700", LATE: "text-amber-800", ABSENT: "text-red-700" };

const answerText = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(", ") : v ?? "");

export function RegistrationManagement({ form, open, onOpenChange, onChanged }: { form: FormView; open: boolean; onOpenChange: (o: boolean) => void; onChanged: () => void }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"registrations" | "attendance" | "slots">("registrations");
  const [slotF, setSlotF] = useState(""); // attendance tab: "" all, "NONE" no slot, or a slot id
  const [draft, setDraft] = useState<EventSlot[] | null>(null); // the slot list being edited
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pickSlotF, setPickSlotF] = useState("");
  const [pickBranchF, setPickBranchF] = useState("");
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusF, setStatusF] = useState<"" | StatusFilter>("");
  const [remarkFor, setRemarkFor] = useState<string | null>(null);
  const [remarkText, setRemarkText] = useState("");
  const [confirmAbsent, setConfirmAbsent] = useState(false);
  const questions = form.fields.filter((f) => !isBlock(f.type));
  const regs = useQuery({ queryKey: ["cell-registrations", form.eventId], queryFn: () => fetchRegistrations(form.eventId), enabled: open, staleTime: 10_000 });
  const rows = useMemo(() => regs.data?.registrations ?? [], [regs.data]);
  const canMark = regs.data?.canMark ?? false;
  const canManage = regs.data?.canManage ?? false;
  const branches = regs.data?.branches ?? null;
  const sum = useMemo(() => attendanceSummary(rows), [rows]);
  const started = istNowKey() >= form.event.startAt;
  const slotted = regs.data?.slotted ?? false;
  const slots = useMemo(() => regs.data?.slots ?? [], [regs.data]);
  const counts = useMemo(() => slotCounts(slots, rows), [slots, rows]);
  // Whole-event: from the event start. Slotted: a student is marked once their own slot has started.
  const rowReady = (r: Registration) => canMark && (slotted ? (() => { const sl = slotOf(slots, r); return !!sl && istNowKey() >= sl.startAt; })() : started);
  const slotLabel = (r: Registration) => { const sl = slotOf(slots, r); return sl ? `${sl.name} · ${dmy(sl.startAt.slice(0, 10))}, ${sl.startAt.slice(11)}-${sl.endAt.slice(11)}` : "No slot"; };
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? rows.filter((r) => [r.profile.name, r.profile.email, r.profile.regdNo, r.profile.mobile, r.profile.branch].some((x) => x.toLowerCase().includes(q))) : rows;
  }, [rows, search]);
  const filtered = useMemo(() => searched.filter((r) => (!statusF || (statusF === "NOT_MARKED" ? !attendanceOf(r) : attendanceOf(r)?.status === statusF))
    && (!slotF || (slotF === "NONE" ? !slotOf(slots, r) : r.slotId === slotF))), [searched, statusF, slotF, slots]);
  const byBranch = useMemo(() => {
    const m = new Map<string, { n: number; came: number }>();
    for (const r of rows) { const k = r.profile.branch || "Unknown"; const c = m.get(k) ?? { n: 0, came: 0 }; const s = attendanceOf(r)?.status; m.set(k, { n: c.n + 1, came: c.came + (s === "PRESENT" || s === "LATE" ? 1 : 0) }); }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [rows]);

  async function mark(entries: { studentId: string; status: AttendanceStatus | null; remark?: string }[]) {
    if (entries.length === 0) return;
    setBusy(true);
    try { await saveAttendance(form.eventId, entries); toast({ variant: "success", title: "Attendance saved." }); await qc.invalidateQueries({ queryKey: ["cell-registrations", form.eventId] }); }
    catch (err) { toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save the attendance." }); }
    finally { setBusy(false); }
  }
  const clearOne = (r: Registration) => mark([{ studentId: r.studentId, status: null }]);
  const markAll = (status: AttendanceStatus, only?: (r: Registration) => boolean) => mark(filtered.filter((r) => rowReady(r) && (!only || only(r))).map((r) => ({ studentId: r.studentId, status })));
  const readyShown = filtered.filter(rowReady);
  const unmarkedShown = readyShown.filter((r) => !attendanceOf(r));
  async function saveRemark(r: Registration) {
    const cur = attendanceOf(r);
    if (cur) await mark([{ studentId: r.studentId, status: cur.status, remark: remarkText }]);
    setRemarkFor(null);
  }
  async function closeOrReopen() {
    setBusy(true);
    try { await setFormClosed(form.eventId, form.state !== "CLOSED"); toast({ variant: "success", title: form.state !== "CLOSED" ? "Registration closed." : "Registration reopened." }); onChanged(); }
    catch (err) { toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to update registration." }); }
    finally { setBusy(false); }
  }
  const fileName = (what: string) => `${what}-${form.event.title.replace(/[^\w]+/g, "-")}`;
  const attendanceRow = (r: Registration, i: number) => { const a = attendanceOf(r); return { n: i + 1, ...r.profile, slot: slotted ? slotLabel(r) : "", status: statusText(r), by: a?.markedByName ?? "", markedAt: a?.markedAt ? formatDateTime(new Date(a.markedAt)) : "", remark: a?.remark ?? "" }; };
  function download() {
    const cols = [
      { key: "n", header: "#" }, ...AUTO_FIELDS.map(([k, h]) => ({ key: k, header: h })),
      ...questions.map((f) => ({ key: f.id, header: plainText(f.label) })), { key: "at", header: "Registered" },
    ];
    exportToCSV(rows.map((r, i) => ({ n: i + 1, ...r.profile, ...Object.fromEntries(questions.map((f) => [f.id, answerText(r.answers[f.id])])), at: formatDateTime(new Date(r.createdAt)) })), fileName("Registrations"), cols);
  }
  function downloadAttendance() {
    const cols = [
      { key: "n", header: "#" }, { key: "name", header: "Name" }, { key: "regdNo", header: "Regd. No" }, { key: "branch", header: "Branch" }, { key: "year", header: "Year" }, { key: "section", header: "Section" },
      ...(slotted ? [{ key: "slot", header: "Slot" }] : []), { key: "status", header: "Attendance" }, { key: "markedAt", header: "Marked At" }, { key: "by", header: "Marked By" }, { key: "remark", header: "Remark" },
    ];
    exportToCSV(rows.map(attendanceRow), fileName("Attendance"), cols);
  }

  // ── slots (a slotted event: the coordinators divide the registered students into time slots) ──
  const slotList = draft ?? slots;
  const eventDate = form.event.startAt.slice(0, 10);
  const editSlot = (id: string, patch: Partial<EventSlot>) => setDraft(slotList.map((sl) => (sl.id === id ? { ...sl, ...patch } : sl)));
  const slotDate = (sl: EventSlot) => sl.startAt.slice(0, 10);
  const setSlotTimes = (sl: EventSlot, date: string, from: string, to: string) => editSlot(sl.id, { startAt: `${date}T${from}`, endAt: `${date}T${to}` });
  const addSlot = () => setDraft([...slotList, { id: Math.random().toString(36).slice(2, 10), name: `Slot ${slotList.length + 1}`, startAt: form.event.startAt, endAt: form.event.endAt.slice(0, 10) === eventDate ? form.event.endAt : `${eventDate}T23:59` }]);
  async function persistSlots() {
    setBusy(true);
    try { await saveSlots(form.eventId, slotList); toast({ variant: "success", title: "Slots saved." }); setDraft(null); await qc.invalidateQueries({ queryKey: ["cell-registrations", form.eventId] }); }
    catch (err) { toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save the slots." }); }
    finally { setBusy(false); }
  }
  const branchOptions = [...new Set(rows.map((r) => r.profile.branch).filter(Boolean))].sort();
  const pickRows = searched.filter((r) => (!pickSlotF || (pickSlotF === "NONE" ? !slotOf(slots, r) : r.slotId === pickSlotF)) && (!pickBranchF || r.profile.branch === pickBranchF));
  const allPicked = pickRows.length > 0 && pickRows.every((r) => picked.has(r.studentId));
  async function assignPicked() {
    if (picked.size === 0) return;
    setBusy(true);
    try { await assignSlot(form.eventId, target === "NONE" ? null : target, [...picked]); toast({ variant: "success", title: target === "NONE" ? "Students removed from their slots." : "Slot assigned." }); setPicked(new Set()); await qc.invalidateQueries({ queryKey: ["cell-registrations", form.eventId] }); }
    catch (err) { toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to assign the slot." }); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-5">
      {/* A screen of its own (the workspace swaps to it), with the sidebar still in view. */}
      <div className="space-y-4">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => onOpenChange(false)}><ArrowLeft className="mr-1.5 size-4" />Back to Events</Button>
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Registrations and Attendance</h1>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{form.event.title}</span>
            <span>· {form.event.cellName}</span>
            {branches && <span>· {branches.join(", ")} students</span>}
            <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${form.state === "OPEN" ? "border-green-200 bg-green-50 text-green-800" : form.state === "SCHEDULED" ? "border-amber-200 bg-amber-50 text-amber-800" : "bg-muted text-muted-foreground"}`}>{form.state === "OPEN" ? "Registration Open" : form.state === "SCHEDULED" ? "Opens Later" : "Registration Closed"}</span>
          </p>
        </div>
        <SegmentedTabs value={tab} onChange={(k) => setTab(k as "registrations" | "attendance" | "slots")} options={[
          { key: "registrations", label: `Registrations · ${rows.length}` },
          { key: "attendance", label: `Attendance · ${sum.present + sum.late} of ${rows.length}` },
          ...(slotted && canMark ? [{ key: "slots", label: counts.unassigned ? `Slots · ${counts.unassigned} to assign` : "Slots" }] : []),
        ]} />
      </div>
      <div className="space-y-5">
          {tab === "registrations" && <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[auto_1fr]">
              <div className="rounded-xl border bg-muted p-4 sm:min-w-44"><p className="text-2xl font-semibold leading-none tabular-nums">{form.capacity ? `${rows.length} / ${form.capacity}` : rows.length}</p><p className="mt-1 text-xs text-muted-foreground">{form.capacity ? "Seats Taken" : "Registered"}</p></div>
              <div className="space-y-2 rounded-xl border bg-card p-4">
                <p className="text-xs font-medium text-muted-foreground">Branch-wise Registrations</p>
                {byBranch.length === 0 ? <p className="text-xs text-muted-foreground">No registrations yet.</p> : byBranch.map(([b, c]) => (
                  <div key={b} className="flex items-center gap-3 text-xs"><span className="w-28 shrink-0 truncate">{b}</span><div className="h-2 flex-1 rounded-full bg-muted"><div className="h-2 rounded-full bg-primary" style={{ width: `${(c.n / rows.length) * 100}%` }} /></div><span className="w-8 text-right tabular-nums">{c.n}</span></div>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-56 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" placeholder="Search by name, email, regd. no or phone" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
              <Button variant="outline" size="sm" onClick={download} disabled={rows.length === 0}><Download className="mr-1 size-3.5" />Export CSV</Button>
              {canManage && <Button variant="outline" size="sm" loading={busy} onClick={() => void closeOrReopen()}>{form.state === "CLOSED" ? "Reopen Registration" : "Close Registration"}</Button>}
            </div>
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="p-3">#</th><th className="p-3">Name</th><th className="p-3">Email</th><th className="p-3">Regd. No</th><th className="p-3">Branch</th><th className="p-3">Year</th>{questions.map((f) => <th key={f.id} className="p-3">{plainText(f.label)}</th>)}<th className="p-3">Registered</th></tr></thead>
                <tbody>
                  {regs.isLoading && <tr><td className="p-6 text-center text-muted-foreground" colSpan={7 + questions.length}>Loading...</td></tr>}
                  {!regs.isLoading && searched.length === 0 && <tr><td className="p-6 text-center text-muted-foreground" colSpan={7 + questions.length}>{rows.length === 0 ? "No registrations yet." : "No registration matches your search."}</td></tr>}
                  {searched.map((r, i) => (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="p-3 text-muted-foreground">{i + 1}</td><td className="p-3 font-medium">{r.profile.name}</td><td className="p-3">{r.profile.email}</td><td className="p-3">{r.profile.regdNo}</td><td className="p-3">{r.profile.branch}</td><td className="p-3">{r.profile.year}</td>
                      {questions.map((f) => <td key={f.id} className="p-3">{f.type === "FILE" && typeof r.answers[f.id] === "string" ? <a href={r.answers[f.id] as string} target="_blank" rel="noreferrer" className="text-primary hover:underline">View file</a> : answerText(r.answers[f.id])}</td>)}
                      <td className="p-3 whitespace-nowrap">{formatDateTime(new Date(r.createdAt))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>}

          {tab === "attendance" && <>
            {canMark && !slotted && !started && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Attendance can be marked once the event starts on {formatDateTime(new Date(`${form.event.startAt}:00+05:30`))}.</p>}
            {canMark && slotted && counts.unassigned > 0 && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{counts.unassigned} {counts.unassigned === 1 ? "student has" : "students have"} no slot yet. Assign slots in the Slots tab; attendance is marked for each student&apos;s own slot once it starts.</p>}
            {regs.data && !canMark && <p className="rounded-md border bg-muted px-3 py-2 text-sm text-muted-foreground">You can see who registered and who attended. The event&apos;s coordinators and the Faculty Head mark attendance.</p>}

            <div className="overflow-hidden rounded-xl border bg-card">
              {/* Counts, in the same blue / red pills as the class attendance sheet. */}
              <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3 text-xs font-semibold">
                <span className="rounded-full bg-muted px-2.5 py-0.5 tabular-nums text-muted-foreground">Registered: {sum.registered}</span>
                <span className="rounded-full bg-blue-50 px-2.5 py-0.5 tabular-nums text-blue-700">Present: {sum.present}</span>
                <span className="rounded-full bg-amber-50 px-2.5 py-0.5 tabular-nums text-amber-800">Late: {sum.late}</span>
                <span className="rounded-full bg-red-50 px-2.5 py-0.5 tabular-nums text-red-700">Absent: {sum.absent}</span>
                <span className="rounded-full bg-muted px-2.5 py-0.5 tabular-nums text-muted-foreground">Not Marked: {sum.notMarked}</span>
                <span className="ml-auto rounded-full border px-2.5 py-0.5 tabular-nums">Attendance: {sum.percent === null ? "-" : `${sum.percent}%`}</span>
              </div>

              {byBranch.length > 1 && (
                <div className="space-y-1.5 border-b bg-muted/20 px-4 py-3">
                  {byBranch.map(([b, c]) => (
                    <div key={b} className="flex items-center gap-3 text-xs"><span className="w-40 shrink-0 truncate">{b}</span><div className="h-1.5 flex-1 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${(c.came / c.n) * 100}%` }} /></div><span className="w-28 text-right tabular-nums text-muted-foreground">{c.came} of {c.n} attended</span></div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
                <div className="relative min-w-56 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" placeholder="Search by name, regd. no or branch" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
                <Select value={statusF || ALL} onValueChange={(v) => setStatusF(v === ALL ? "" : (v as StatusFilter))}>
                  <SelectTrigger aria-label="Filter by attendance" className="h-10 w-44"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value={ALL}>All Attendance</SelectItem>{ATTENDANCE_STATUSES.map((k) => <SelectItem key={k} value={k}>{STATUS_LABEL[k]}</SelectItem>)}<SelectItem value="NOT_MARKED">Not Marked</SelectItem></SelectContent>
                </Select>
                {slotted && (
                  <Select value={slotF || ALL} onValueChange={(v) => setSlotF(v === ALL ? "" : v)}>
                    <SelectTrigger aria-label="Filter by slot" className="h-10 w-44"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value={ALL}>All Slots</SelectItem>{slots.map((sl) => <SelectItem key={sl.id} value={sl.id}>{sl.name}</SelectItem>)}<SelectItem value="NONE">No Slot</SelectItem></SelectContent>
                  </Select>
                )}
                <Button variant="outline" size="sm" onClick={downloadAttendance} disabled={rows.length === 0}><Download className="mr-1 size-3.5" />Export Report</Button>
              </div>

              {canMark && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2.5">
                  <span className="text-xs text-muted-foreground">{search || statusF || slotF ? `Bulk actions apply to the ${readyShown.length} shown who can be marked.` : "Bulk actions apply to everyone registered."}</span>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="mr-2 hidden items-center gap-3 text-xs font-medium sm:inline-flex">
                      <span className="inline-flex items-center gap-1.5 text-blue-700"><span className="size-2.5 rounded-full bg-blue-600" />Present</span>
                      <span className="inline-flex items-center gap-1.5 text-amber-800"><span className="size-2.5 rounded-full bg-amber-500" />Late</span>
                      <span className="inline-flex items-center gap-1.5 text-red-700"><span className="size-2.5 rounded-full bg-red-600" />Absent</span>
                    </span>
                    <Button size="sm" disabled={busy || readyShown.length === 0} onClick={() => void markAll("PRESENT")}>Mark All Present</Button>
                    <Button size="sm" variant="outline" disabled={busy || unmarkedShown.length === 0} onClick={() => setConfirmAbsent(true)}>Mark Remaining Absent</Button>
                  </span>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <tr><th className="w-[1%] whitespace-nowrap px-4 py-3 text-center">S.No</th><th className="whitespace-nowrap px-3 py-3">Regd. No</th><th className="px-3 py-3">Name</th><th className="hidden px-3 py-3 md:table-cell">Branch</th>{slotted && <th className="hidden px-3 py-3 xl:table-cell">Slot</th>}<th className="border-l px-3 py-3 text-center">Attendance</th><th className="hidden px-3 py-3 lg:table-cell">Marked By</th></tr>
                  </thead>
                  <tbody className="divide-y">
                    {regs.isLoading && <tr><td className="p-6 text-center text-muted-foreground" colSpan={7}>Loading...</td></tr>}
                    {!regs.isLoading && filtered.length === 0 && <tr><td className="p-6 text-center text-muted-foreground" colSpan={7}>{rows.length === 0 ? "No registrations yet." : "No student matches the search or the filter."}</td></tr>}
                    {filtered.map((r, i) => {
                      const a = attendanceOf(r);
                      return (
                        <tr key={r.id} className="align-middle">
                          <td className="w-[1%] whitespace-nowrap px-4 py-2.5 text-center text-xs tabular-nums text-muted-foreground">{i + 1}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-base font-semibold tracking-tight">{r.profile.regdNo || "-"}</td>
                          <td className="px-3 py-2.5"><p className="font-medium">{r.profile.name}</p><p className="text-xs text-muted-foreground md:hidden">{r.profile.branch}{r.profile.year ? ` · Year ${r.profile.year}` : ""}</p></td>
                          <td className="hidden px-3 py-2.5 md:table-cell"><p>{r.profile.branch}</p><p className="text-xs text-muted-foreground">{r.profile.year ? `Year ${r.profile.year}` : ""}{r.profile.section ? ` · ${r.profile.section}` : ""}</p></td>
                          {slotted && <td className="hidden px-3 py-2.5 text-xs xl:table-cell">{slotOf(slots, r) ? slotLabel(r) : <span className="text-amber-800">No slot</span>}</td>}
                          <td className="border-l px-3 py-2.5">
                            <div className="flex items-center justify-center gap-3" role="group" aria-label={`Attendance of ${r.profile.name}`}>
                              <Switch checked={a?.status === "PRESENT" || a?.status === "LATE"} disabled={!rowReady(r) || busy}
                                onCheckedChange={(on) => void mark([{ studentId: r.studentId, status: on ? "PRESENT" : "ABSENT", remark: a?.remark }])}
                                className={a ? SWITCH[a.status] : undefined} aria-label={`Mark ${r.profile.name} present`} />
                              <span className={`w-20 text-xs font-semibold ${a ? STATUS_TEXT[a.status] : "text-muted-foreground"}`}>{a ? STATUS_LABEL[a.status] : "Not Marked"}</span>
                              <label className={`flex w-16 items-center gap-1.5 text-xs ${a && a.status !== "ABSENT" ? "" : "invisible"}`}>
                                <Checkbox checked={a?.status === "LATE"} disabled={!rowReady(r) || busy} onCheckedChange={(c) => void mark([{ studentId: r.studentId, status: c ? "LATE" : "PRESENT", remark: a?.remark }])} aria-label={`${r.profile.name} came late`} />Late
                              </label>
                              {a && canMark && <button type="button" disabled={!rowReady(r) || busy} onClick={() => void clearOne(r)} className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50">Clear</button>}
                              <button type="button" disabled={!a || busy || !canMark} aria-label={`Remark for ${r.profile.name}`} title="Add a remark" onClick={() => { setRemarkFor(r.studentId); setRemarkText(a?.remark ?? ""); }} className={`flex size-8 items-center justify-center rounded-md border bg-background disabled:opacity-50 ${a?.remark ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}><MessageSquare className="size-4" /></button>
                            </div>
                            {remarkFor === r.studentId && (
                              <div className="mt-2 flex items-center gap-1"><Input autoFocus maxLength={200} aria-label="Remark" className="h-8" placeholder="Remark (optional)" value={remarkText} onChange={(e) => setRemarkText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void saveRemark(r); }} /><Button size="sm" onClick={() => void saveRemark(r)}>Save</Button><Button size="sm" variant="ghost" onClick={() => setRemarkFor(null)}>Cancel</Button></div>
                            )}
                          </td>
                          <td className="hidden px-3 py-2.5 text-xs lg:table-cell">
                            {a ? <><p className="text-muted-foreground">{a.markedByName ? `${a.markedByName} · ` : ""}{formatDateTime(new Date(a.markedAt))}</p>{a.remark && <p className="mt-0.5 text-foreground">{a.remark}</p>}</> : <span className="text-muted-foreground">Not Marked</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {sum.absent > 0 && (
                <div className="space-y-1 border-t bg-muted/20 px-4 py-3">
                  <p className="text-xs font-semibold text-red-700">Absentees: {sum.absent}</p>
                  <p className="break-words font-mono text-xs text-red-700">{rows.filter((r) => attendanceOf(r)?.status === "ABSENT").map((r) => r.profile.regdNo || r.profile.name).join(", ")}</p>
                </div>
              )}
            </div>
          </>}

          {tab === "slots" && canMark && <>
            <section className="space-y-4 rounded-xl border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><h2 className="text-lg font-semibold tracking-tight">Slots</h2><p className="text-xs text-muted-foreground">A student is under permission, and marked present or absent, only for their own slot. Slots must be within the event time ({formatDateTime(new Date(`${form.event.startAt}:00+05:30`))} to {formatDateTime(new Date(`${form.event.endAt}:00+05:30`))}).</p></div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" onClick={addSlot}><Plus className="mr-1 size-3.5" />Add Slot</Button>
                  {draft && <Button size="sm" loading={busy} onClick={() => void persistSlots()}>Save Slots</Button>}
                  {draft && <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Discard</Button>}
                </div>
              </div>
              {slotList.length === 0 ? <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">No slots yet. Add the slots, then divide the registered students into them.</p> : (
                <div className="space-y-2">
                  {slotList.map((sl) => (
                    <div key={sl.id} className="grid grid-cols-1 items-center gap-2 rounded-md border bg-muted/30 p-3 sm:grid-cols-[1.4fr_1fr_7rem_7rem_auto_auto]">
                      <Input aria-label="Slot name" value={sl.name} maxLength={60} onChange={(e) => editSlot(sl.id, { name: e.target.value })} />
                      <Input type="date" aria-label="Slot date" value={slotDate(sl)} onChange={(e) => setSlotTimes(sl, e.target.value, sl.startAt.slice(11), sl.endAt.slice(11))} />
                      <Input type="time" aria-label="Slot starts" value={sl.startAt.slice(11)} onChange={(e) => setSlotTimes(sl, slotDate(sl), e.target.value, sl.endAt.slice(11))} />
                      <Input type="time" aria-label="Slot ends" value={sl.endAt.slice(11)} onChange={(e) => setSlotTimes(sl, slotDate(sl), sl.startAt.slice(11), e.target.value)} />
                      <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{counts.bySlot[sl.id] ?? 0} students</span>
                      <Button variant="ghost" size="icon" aria-label={`Remove ${sl.name}`} onClick={() => setDraft(slotList.filter((x) => x.id !== sl.id))}><Trash2 className="size-4" /></Button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <div className="overflow-hidden rounded-xl border bg-card">
              <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">Without a slot: {counts.unassigned}</span>
                <div className="relative min-w-48 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" placeholder="Search by name, regd. no or branch" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
                <Select value={pickSlotF || ALL} onValueChange={(v) => setPickSlotF(v === ALL ? "" : v)}>
                  <SelectTrigger aria-label="Filter by slot" className="h-10 w-40"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value={ALL}>All Slots</SelectItem>{slots.map((sl) => <SelectItem key={sl.id} value={sl.id}>{sl.name}</SelectItem>)}<SelectItem value="NONE">No Slot</SelectItem></SelectContent>
                </Select>
                {branchOptions.length > 1 && (
                  <Select value={pickBranchF || ALL} onValueChange={(v) => setPickBranchF(v === ALL ? "" : v)}>
                    <SelectTrigger aria-label="Filter by branch" className="h-10 w-44"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value={ALL}>All Branches</SelectItem>{branchOptions.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2.5">
                <span className="text-xs text-muted-foreground">{picked.size ? `${picked.size} selected` : "Tick students, or tick all shown to divide a group at once."}{draft ? " Save the slots before assigning." : ""}</span>
                <span className="flex flex-wrap items-center gap-2">
                  <Select value={target} onValueChange={setTarget}>
                    <SelectTrigger aria-label="Slot to assign" className="h-9 w-52"><SelectValue placeholder="Choose a slot" /></SelectTrigger>
                    <SelectContent>{slots.map((sl) => <SelectItem key={sl.id} value={sl.id}>{sl.name} · {sl.startAt.slice(11)}-{sl.endAt.slice(11)}</SelectItem>)}<SelectItem value="NONE">Remove from slot</SelectItem></SelectContent>
                  </Select>
                  <Button size="sm" loading={busy} disabled={picked.size === 0 || !target || !!draft} onClick={() => void assignPicked()}>Assign</Button>
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="w-[1%] px-4 py-3"><Checkbox checked={allPicked} disabled={pickRows.length === 0} onCheckedChange={(c) => setPicked(c ? new Set(pickRows.map((r) => r.studentId)) : new Set())} aria-label="Select all shown" /></th>
                      <th className="whitespace-nowrap px-3 py-3">Regd. No</th><th className="px-3 py-3">Name</th><th className="hidden px-3 py-3 md:table-cell">Branch</th><th className="px-3 py-3">Slot</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {!regs.isLoading && pickRows.length === 0 && <tr><td className="p-6 text-center text-muted-foreground" colSpan={5}>{rows.length === 0 ? "No registrations yet." : "No student matches the search or the filters."}</td></tr>}
                    {pickRows.map((r) => (
                      <tr key={r.id}>
                        <td className="w-[1%] px-4 py-2.5"><Checkbox checked={picked.has(r.studentId)} onCheckedChange={(c) => setPicked((prev) => { const n = new Set(prev); if (c) n.add(r.studentId); else n.delete(r.studentId); return n; })} aria-label={`Select ${r.profile.name}`} /></td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-base font-semibold tracking-tight">{r.profile.regdNo || "-"}</td>
                        <td className="px-3 py-2.5 font-medium">{r.profile.name}</td>
                        <td className="hidden px-3 py-2.5 md:table-cell">{r.profile.branch}{r.profile.year ? ` \u00b7 Year ${r.profile.year}` : ""}</td>
                        <td className="px-3 py-2.5 text-xs">{slotOf(slots, r) ? slotLabel(r) : <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-800">No slot</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>}
      </div>

      <Dialog open={confirmAbsent} onOpenChange={setConfirmAbsent}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Mark Remaining Absent</DialogTitle><DialogDescription>{unmarkedShown.length} {unmarkedShown.length === 1 ? "student who is" : "students who are"} not marked yet will be recorded as Absent. Students already marked are not changed.</DialogDescription></DialogHeader>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setConfirmAbsent(false)}>Cancel</Button><Button loading={busy} onClick={() => { setConfirmAbsent(false); void markAll("ABSENT", (r) => !attendanceOf(r)); }}>Mark Absent</Button></div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
