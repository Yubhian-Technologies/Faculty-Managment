"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, MessageSquare, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { plainText } from "@/lib/cells/richText";
import { ATTENDANCE_STATUSES, AUTO_FIELDS, attendanceOf, attendanceSummary, isBlock, istNowKey, type AttendanceStatus, type Registration } from "@/lib/cells/registration";
import type { FormView } from "@/lib/cells/registrationService";
import { exportToCSV, formatDateTime } from "@/lib/utils";
import { fetchRegistrations, saveAttendance, setFormClosed } from "./api";

// Registration management for the coordinator who raised the event and the cell's Faculty Head: how full it is, who registered,
// attendance from the event's start (Present / Late / Absent, who marked it and when, one by one or in bulk, still open once the
// event is over), Excel-ready CSVs, and closing (or reopening) registration early.

const ALL = "__ALL__";
type StatusFilter = AttendanceStatus | "NOT_MARKED";
const STATUS_LABEL: Record<AttendanceStatus, string> = { PRESENT: "Present", LATE: "Late", ABSENT: "Absent" };
const statusText = (r: Registration) => { const a = attendanceOf(r); return a ? STATUS_LABEL[a.status] : "Not Marked"; };
const ACTIVE: Record<AttendanceStatus, string> = { PRESENT: "border-green-200 bg-green-50 text-green-800", LATE: "border-amber-200 bg-amber-50 text-amber-800", ABSENT: "border-red-200 bg-red-50 text-red-800" };

const answerText = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(", ") : v ?? "");

export function RegistrationManagement({ form, open, onOpenChange, onChanged }: { form: FormView; open: boolean; onOpenChange: (o: boolean) => void; onChanged: () => void }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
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
  const editable = started && canMark;
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (!statusF || (statusF === "NOT_MARKED" ? !attendanceOf(r) : attendanceOf(r)?.status === statusF))
      && (!q || [r.profile.name, r.profile.email, r.profile.regdNo, r.profile.mobile, r.profile.branch].some((x) => x.toLowerCase().includes(q))));
  }, [rows, search, statusF]);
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
  // Clicking the status a student already has clears it back to Not Marked; the remark rides along when it is kept.
  const setOne = (r: Registration, status: AttendanceStatus) => { const cur = attendanceOf(r); return mark([{ studentId: r.studentId, status: cur?.status === status ? null : status, remark: cur?.status === status ? undefined : cur?.remark }]); };
  const markAll = (status: AttendanceStatus, only?: (r: Registration) => boolean) => mark(filtered.filter((r) => !only || only(r)).map((r) => ({ studentId: r.studentId, status })));
  const unmarkedShown = filtered.filter((r) => !attendanceOf(r));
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
  const attendanceRow = (r: Registration, i: number) => { const a = attendanceOf(r); return { n: i + 1, ...r.profile, status: statusText(r), by: a?.markedByName ?? "", markedAt: a?.markedAt ? formatDateTime(new Date(a.markedAt)) : "", remark: a?.remark ?? "" }; };
  function download() {
    const cols = [
      { key: "n", header: "#" }, ...AUTO_FIELDS.map(([k, h]) => ({ key: k, header: h })),
      ...questions.map((f) => ({ key: f.id, header: plainText(f.label) })), { key: "at", header: "Registered" },
      { key: "status", header: "Attendance" }, { key: "by", header: "Marked By" }, { key: "markedAt", header: "Marked At" }, { key: "remark", header: "Remark" },
    ];
    exportToCSV(rows.map((r, i) => ({ ...attendanceRow(r, i), ...Object.fromEntries(questions.map((f) => [f.id, answerText(r.answers[f.id])])), at: formatDateTime(new Date(r.createdAt)) })), fileName("Registrations"), cols);
  }
  function downloadAttendance() {
    const cols = [
      { key: "n", header: "#" }, { key: "name", header: "Name" }, { key: "regdNo", header: "Regd. No" }, { key: "branch", header: "Branch" }, { key: "year", header: "Year" }, { key: "section", header: "Section" },
      { key: "status", header: "Attendance" }, { key: "markedAt", header: "Marked At" }, { key: "by", header: "Marked By" }, { key: "remark", header: "Remark" },
    ];
    exportToCSV(rows.map(attendanceRow), fileName("Attendance"), cols);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <DialogHeader className="border-b px-6 py-4 pr-12">
          <DialogTitle>Registrations and Attendance</DialogTitle>
          <DialogDescription>{form.event.title}{branches ? ` · ${branches.join(", ")} students` : ""} · {form.state === "OPEN" ? "Registration is open" : form.state === "SCHEDULED" ? "Opens later" : "Registration is closed"}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-5 overflow-y-auto bg-muted/20 px-6 py-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {([["Registered", form.capacity ? `${sum.registered} / ${form.capacity}` : sum.registered], ["Present", sum.present], ["Late", sum.late], ["Absent", sum.absent], ["Not Marked", sum.notMarked], ["Attendance", sum.percent === null ? "-" : `${sum.percent}%`]] as const).map(([k, n]) => (
              <div key={k} className="rounded-xl border bg-muted p-4"><p className="text-2xl font-semibold leading-none tabular-nums">{n}</p><p className="mt-1 text-xs text-muted-foreground">{k}</p></div>
            ))}
          </div>
          <div className="space-y-2 rounded-xl border bg-card p-4">
            <p className="text-xs font-medium text-muted-foreground">Branch-wise Registrations and Attendance</p>
            {byBranch.length === 0 ? <p className="text-xs text-muted-foreground">No registrations yet.</p> : byBranch.map(([b, c]) => (
              <div key={b} className="flex items-center gap-3 text-xs"><span className="w-28 shrink-0 truncate">{b}</span><div className="h-2 flex-1 rounded-full bg-muted"><div className="h-2 rounded-full bg-primary" style={{ width: `${(c.n / rows.length) * 100}%` }} /></div><span className="w-24 text-right tabular-nums">{c.came} of {c.n} attended</span></div>
            ))}
          </div>
          {canMark && !started && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Attendance can be marked once the event starts on {formatDateTime(new Date(`${form.event.startAt}:00+05:30`))}.</p>}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-56 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" placeholder="Search by name, email, regd. no or phone" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            <Select value={statusF || ALL} onValueChange={(v) => setStatusF(v === ALL ? "" : (v as StatusFilter))}>
              <SelectTrigger aria-label="Filter by attendance" className="h-10 w-44"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>All Attendance</SelectItem>{ATTENDANCE_STATUSES.map((k) => <SelectItem key={k} value={k}>{STATUS_LABEL[k]}</SelectItem>)}<SelectItem value="NOT_MARKED">Not Marked</SelectItem></SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={download} disabled={rows.length === 0}><Download className="mr-1 size-3.5" />Export CSV</Button>
            <Button variant="outline" size="sm" onClick={downloadAttendance} disabled={rows.length === 0}><Download className="mr-1 size-3.5" />Export Attendance Report</Button>
            {canManage && <Button variant="outline" size="sm" loading={busy} onClick={() => void closeOrReopen()}>{form.state === "CLOSED" ? "Reopen Registration" : "Close Registration"}</Button>}
          </div>

          {canMark && <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
            <p className="mr-auto text-sm text-muted-foreground">{search || statusF ? `Applies to the ${filtered.length} shown.` : "Applies to everyone registered."}</p>
            <Button size="sm" disabled={!editable || busy || filtered.length === 0} onClick={() => void markAll("PRESENT")}>Mark All Present</Button>
            <Button size="sm" variant="outline" disabled={!editable || busy || unmarkedShown.length === 0} onClick={() => setConfirmAbsent(true)}>Mark Remaining Absent</Button>
          </div>}
          {regs.data && !canMark && <p className="rounded-md border bg-muted px-3 py-2 text-sm text-muted-foreground">You can see who registered and who attended. The event&apos;s coordinators and the Faculty Head mark attendance.</p>}

          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="p-3">#</th><th className="p-3">Name</th><th className="p-3">Email</th><th className="p-3">Regd. No</th><th className="p-3">Branch</th><th className="p-3">Year</th>{questions.map((f) => <th key={f.id} className="p-3">{plainText(f.label)}</th>)}<th className="p-3">Registered</th><th className="p-3 text-center">Attendance</th></tr></thead>
              <tbody>
                {regs.isLoading && <tr><td className="p-6 text-center text-muted-foreground" colSpan={8 + questions.length}>Loading...</td></tr>}
                {!regs.isLoading && filtered.length === 0 && <tr><td className="p-6 text-center text-muted-foreground" colSpan={8 + questions.length}>{rows.length === 0 ? "No registrations yet." : "No registration matches your search."}</td></tr>}
                {filtered.map((r, i) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="p-3 text-muted-foreground">{i + 1}</td><td className="p-3 font-medium">{r.profile.name}</td><td className="p-3">{r.profile.email}</td><td className="p-3">{r.profile.regdNo}</td><td className="p-3">{r.profile.branch}</td><td className="p-3">{r.profile.year}</td>
                    {questions.map((f) => <td key={f.id} className="p-3">{f.type === "FILE" && typeof r.answers[f.id] === "string" ? <a href={r.answers[f.id] as string} target="_blank" rel="noreferrer" className="text-primary hover:underline">View file</a> : answerText(r.answers[f.id])}</td>)}
                    <td className="p-3 whitespace-nowrap">{formatDateTime(new Date(r.createdAt))}</td>
                    <td className="p-3">{(() => { const a = attendanceOf(r); return (
                      <div className="flex min-w-60 flex-col items-center gap-1">
                        <div className="flex items-center gap-1" role="group" aria-label={`Attendance of ${r.profile.name}`}>
                          {ATTENDANCE_STATUSES.map((k) => (
                            <button key={k} type="button" disabled={!editable || busy} aria-pressed={a?.status === k} onClick={() => void setOne(r, k)}
                              className={`h-8 rounded-md border px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${a?.status === k ? ACTIVE[k] : "text-muted-foreground hover:border-foreground/20 hover:text-foreground"}`}>{STATUS_LABEL[k]}</button>
                          ))}
                          <button type="button" disabled={!a || busy || !canMark} aria-label={`Remark for ${r.profile.name}`} onClick={() => { setRemarkFor(r.studentId); setRemarkText(a?.remark ?? ""); }} className={`flex size-8 items-center justify-center rounded-md border disabled:opacity-50 ${a?.remark ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}><MessageSquare className="size-4" /></button>
                        </div>
                        <p className="text-xs text-muted-foreground">{a ? `${a.markedByName ? `Marked by ${a.markedByName}, ` : ""}${formatDateTime(new Date(a.markedAt))}` : "Not Marked"}</p>
                        {a?.remark && remarkFor !== r.studentId && <p className="max-w-56 truncate text-xs" title={a.remark}>{a.remark}</p>}
                        {remarkFor === r.studentId && (
                          <div className="flex w-full items-center gap-1"><Input autoFocus maxLength={200} aria-label="Remark" className="h-8" placeholder="Remark (optional)" value={remarkText} onChange={(e) => setRemarkText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void saveRemark(r); }} /><Button size="sm" onClick={() => void saveRemark(r)}>Save</Button></div>
                        )}
                      </div>
                    ); })()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </DialogContent>

      <Dialog open={confirmAbsent} onOpenChange={setConfirmAbsent}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Mark Remaining Absent</DialogTitle><DialogDescription>{unmarkedShown.length} {unmarkedShown.length === 1 ? "student who is" : "students who are"} not marked yet will be recorded as Absent. Students already marked are not changed.</DialogDescription></DialogHeader>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setConfirmAbsent(false)}>Cancel</Button><Button loading={busy} onClick={() => { setConfirmAbsent(false); void markAll("ABSENT", (r) => !attendanceOf(r)); }}>Mark Absent</Button></div>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
