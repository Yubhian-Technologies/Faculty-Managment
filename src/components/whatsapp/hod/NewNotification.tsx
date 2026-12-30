"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, Search, Send } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tag } from "@/components/dashboard/DashboardParts";
import { toast } from "@/hooks/useToast";
import { INELIGIBLE_LABEL, type Ineligible, type SubjectMark } from "@/lib/whatsapp/midReport";
import { MessagePreview, type MidReportMessage } from "./MessagePreview";
import { semesterOptionLabel, yearOptionLabel } from "@/lib/academic/format";

// HOD > WhatsApp Notifications > New Notification: filters -> Fetch Student Academic Reports -> the student table
// (eligibility, masked number, marks status) with a per-student preview -> select -> Send (confirmation) -> the
// campaign is created and sent in chunks while this page is open (progress), never before the HOD confirms.

interface Options { message: MidReportMessage; academicYear: string; years: { year: number; sections: { id: string; label: string; department: string }[]; semesters: number[]; currentSemester: number | null }[] }
interface Row {
  studentId: string; name: string; rollNumber: string; section: string; sectionId: string; department: string;
  held: number; attended: number; percent: number | null; marks: SubjectMark[]; expectedSubjects: number; publishedSubjects: number;
  maskedNumber: string; eligible: boolean; reasons: Ineligible[]; alreadySentAt: string | null; variables: string[];
}

async function post<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const d = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(d.error ?? "Unable to complete the request.");
  return d;
}

export function NewNotification({ onSent }: { onSent: (campaignId: string) => void }) {
  const opts = useQuery({
    queryKey: ["hod-wa", "options"], staleTime: 10 * 60_000,
    queryFn: async () => { const r = await fetch("/api/college/hod/whatsapp/options"); const d = await r.json(); if (!r.ok) throw new Error(d.error); return d as Options; },
  });
  const [year, setYear] = useState<number | null>(null);
  const [semester, setSemester] = useState<number | null>(null);
  const [section, setSection] = useState("all");
  const [mid, setMid] = useState(1);
  const yearOpt = opts.data?.years.find((y) => y.year === (year ?? opts.data?.years[0]?.year));
  const effYear = yearOpt?.year ?? null;
  const effSem = semester ?? yearOpt?.currentSemester ?? yearOpt?.semesters[0] ?? null;

  const [rows, setRows] = useState<Row[] | null>(null);
  const [fetched, setFetched] = useState<{ academicYear: string; semester: number; year: number; sectionIds: string[]; midNumber: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [sectionFilter, setSectionFilter] = useState("all");
  const [previewOf, setPreviewOf] = useState<Row | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [resendReason, setResendReason] = useState("");
  const [progress, setProgress] = useState<{ total: number; done: number } | null>(null);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);

  async function fetchReports() {
    if (!opts.data || effYear == null || effSem == null) return;
    const f = { academicYear: opts.data.academicYear, semester: effSem, year: effYear, sectionIds: section === "all" ? [] : [section], midNumber: mid };
    setLoading(true); setRows(null); setSelected(new Set());
    try {
      const d = await post<{ rows: Row[] }>("/api/college/hod/whatsapp/preview", f);
      setRows(d.rows); setFetched(f); setSectionFilter("all");
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setLoading(false); }
  }

  const term = q.trim().toLowerCase();
  const shown = useMemo(() => (rows ?? []).filter((r) => (sectionFilter === "all" || r.sectionId === sectionFilter)
    && (!term || r.name.toLowerCase().includes(term) || r.rollNumber.toLowerCase().includes(term))), [rows, sectionFilter, term]);
  const stats = useMemo(() => {
    const all = rows ?? [];
    return {
      fetched: all.length, eligible: all.filter((r) => r.eligible).length, ineligible: all.filter((r) => !r.eligible).length,
      noNumber: all.filter((r) => r.reasons.includes("NO_PARENT_NUMBER")).length,
      unpublished: all.filter((r) => r.reasons.includes("MARKS_NOT_PUBLISHED")).length,
      sent: all.filter((r) => r.reasons.includes("ALREADY_SENT")).length,
    };
  }, [rows]);
  // A student already sent may be picked only for a deliberate "Send Again" (reason, audited) - nothing else ineligible.
  const selectable = (r: Row) => r.eligible || r.reasons.every((x) => x === "ALREADY_SENT");
  const picked = (rows ?? []).filter((r) => selected.has(r.studentId));
  const resend = picked.some((r) => !r.eligible);
  const toggle = (id: string, on: boolean) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  async function send() {
    if (!fetched || !picked.length) return;
    if (resend && !resendReason.trim()) { toast({ variant: "destructive", title: "Enter the reason for sending again." }); return; }
    setConfirm(false);
    try {
      const { campaign } = await post<{ campaign: { id: string } }>("/api/college/hod/whatsapp/campaigns", { ...fetched, studentIds: picked.map((r) => r.studentId), ...(resend ? { resend: { reason: resendReason.trim() } } : {}) });
      setProgress({ total: picked.length, done: 0 });
      let remaining = picked.length;
      for (let guard = 0; remaining > 0 && guard < 400 && !stop.current; guard++) {
        const r = await post<{ remaining: number; deferred: number; busy?: boolean }>(`/api/college/hod/whatsapp/campaigns/${campaign.id}/send`);
        remaining = r.remaining;
        setProgress({ total: picked.length, done: picked.length - remaining });
        if (r.busy) await new Promise((res) => setTimeout(res, 5000));
        else if (r.deferred) await new Promise((res) => setTimeout(res, 3000));
      }
      toast({ title: remaining ? "Sending paused. Open the campaign to continue." : `WhatsApp messages submitted for ${picked.length} student${picked.length === 1 ? "" : "s"}.` });
      setProgress(null); setRows(null); setSelected(new Set()); setResendReason("");
      onSent(campaign.id);
    } catch (e) {
      setProgress(null);
      toast({ variant: "destructive", title: (e as Error).message });
    }
  }

  if (opts.isError) return <p className="py-8 text-center text-sm text-destructive">{(opts.error as Error).message}</p>;

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <div className="space-y-1.5"><Label>Academic Year</Label><Input value={opts.data?.academicYear ?? ""} readOnly className="w-32" /></div>
          <div className="space-y-1.5"><Label>Year</Label>
            <Select value={effYear != null ? String(effYear) : ""} onValueChange={(v) => { setYear(Number(v)); setSemester(null); setSection("all"); }}>
              <SelectTrigger className="w-32"><SelectValue placeholder="Year" /></SelectTrigger>
              <SelectContent>{opts.data?.years.map((y) => <SelectItem key={y.year} value={String(y.year)}>{yearOptionLabel(y.year)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label>Semester</Label>
            <Select value={effSem != null ? String(effSem) : ""} onValueChange={(v) => setSemester(Number(v))}>
              <SelectTrigger className="w-36"><SelectValue placeholder="Semester" /></SelectTrigger>
              <SelectContent>{(yearOpt?.semesters ?? []).map((s) => <SelectItem key={s} value={String(s)}>{semesterOptionLabel(s, yearOpt?.semesters)}{s === yearOpt?.currentSemester ? " (current)" : ""}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label>Section</Label>
            <Select value={section} onValueChange={setSection}>
              <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Sections</SelectItem>
                {(yearOpt?.sections ?? []).map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label>Mid Examination</Label>
            <Select value={String(mid)} onValueChange={(v) => setMid(Number(v))}>
              <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="1">MID-1</SelectItem><SelectItem value="2">MID-2</SelectItem></SelectContent>
            </Select>
          </div>
          <Button onClick={() => void fetchReports()} loading={loading} disabled={!opts.data || effYear == null || effSem == null}>Fetch Student Academic Reports</Button>
        </CardContent>
      </Card>

      {rows && (
        <>
          <div className="flex flex-wrap gap-2 text-xs">
            <Tag tone="info">Fetched {stats.fetched}</Tag>
            <Tag tone="good">Eligible {stats.eligible}</Tag>
            <Tag tone="warn">Not Eligible {stats.ineligible}</Tag>
            <Tag tone="info">Selected {selected.size}</Tag>
            <Tag tone="crit">No Parent Number {stats.noNumber}</Tag>
            <Tag tone="warn">Marks Not Published {stats.unpublished}</Tag>
            <Tag tone="info">Already Sent {stats.sent}</Tag>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-56 flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or Regd. No" className="pl-9" />
            </div>
            <Select value={sectionFilter} onValueChange={setSectionFilter}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Sections</SelectItem>
                {[...new Map(rows.map((r) => [r.sectionId, r.section])).entries()].map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button variant="outline" onClick={() => setSelected(new Set(rows.filter((r) => r.eligible).map((r) => r.studentId)))}>Select All Eligible</Button>
            <Button variant="outline" onClick={() => setSelected(new Set())} disabled={!selected.size}>Clear</Button>
            <Button onClick={() => setConfirm(true)} disabled={!selected.size || !!progress}><Send className="mr-1.5 h-4 w-4" />Send WhatsApp Notifications</Button>
          </div>
          {progress && (
            <div className="space-y-1">
              <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} /></div>
              <p className="text-xs text-muted-foreground">Submitting {progress.done} of {progress.total}. Keep this page open.</p>
            </div>
          )}
          <Card>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2.5"><Checkbox aria-label="Select all shown eligible" checked={shown.length > 0 && shown.filter((r) => r.eligible).every((r) => selected.has(r.studentId))}
                      onCheckedChange={(v) => setSelected((s) => { const n = new Set(s); for (const r of shown.filter((x) => x.eligible)) { if (v) n.add(r.studentId); else n.delete(r.studentId); } return n; })} /></th>
                    <th className="px-3 py-2.5">Student Name</th><th className="px-3 py-2.5">Regd. No</th><th className="px-3 py-2.5">Section</th>
                    <th className="px-3 py-2.5 text-right">Attendance</th><th className="px-3 py-2.5">Mid</th><th className="px-3 py-2.5">Marks Status</th>
                    <th className="px-3 py-2.5">Parent Number</th><th className="px-3 py-2.5">Validation</th><th className="px-3 py-2.5" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {shown.map((r) => (
                    <tr key={r.studentId} className={r.eligible ? "" : "bg-muted/20"}>
                      <td className="px-3 py-2"><Checkbox aria-label={`Select ${r.name}`} disabled={!selectable(r)} checked={selected.has(r.studentId)} onCheckedChange={(v) => toggle(r.studentId, !!v)} /></td>
                      <td className="px-3 py-2 font-medium">{r.name}</td>
                      <td className="px-3 py-2 font-mono text-xs">{r.rollNumber}</td>
                      <td className="px-3 py-2">{r.section}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${r.percent != null && r.percent < 75 ? "font-semibold text-red-600" : ""}`}>{r.percent == null ? "-" : `${r.percent.toFixed(2)}%`}</td>
                      <td className="px-3 py-2">MID-{fetched?.midNumber}</td>
                      <td className="px-3 py-2">{r.expectedSubjects > 0 && r.publishedSubjects >= r.expectedSubjects ? <Tag tone="good">Published</Tag> : <Tag tone="warn">{r.publishedSubjects} of {r.expectedSubjects} published</Tag>}</td>
                      <td className="px-3 py-2 font-mono text-xs">{r.maskedNumber || <span className="text-red-600">Missing</span>}</td>
                      <td className="px-3 py-2">{r.eligible ? <Tag tone="good">Eligible</Tag> : <span className="text-xs text-muted-foreground">{r.reasons.map((x) => x === "ALREADY_SENT" && r.alreadySentAt ? `Sent on ${new Date(r.alreadySentAt).toLocaleDateString("en-GB")}` : INELIGIBLE_LABEL[x]).join("; ")}</span>}</td>
                      <td className="px-3 py-2"><Button size="sm" variant="ghost" onClick={() => setPreviewOf(r)}><Eye className="mr-1 h-3.5 w-3.5" />Preview</Button></td>
                    </tr>
                  ))}
                  {shown.length === 0 && <tr><td colSpan={10} className="px-3 py-10 text-center text-muted-foreground">No students match.</td></tr>}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}

      <Dialog open={!!previewOf} onOpenChange={(o) => { if (!o) setPreviewOf(null); }}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader><DialogTitle>{previewOf?.name} · {previewOf?.rollNumber}</DialogTitle><DialogDescription>{previewOf?.section} · MID-{fetched?.midNumber}</DialogDescription></DialogHeader>
          {previewOf && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg border p-2"><p className="text-lg font-bold">{previewOf.held}</p><p className="text-xs text-muted-foreground">Classes Held</p></div>
                <div className="rounded-lg border p-2"><p className="text-lg font-bold">{previewOf.attended}</p><p className="text-xs text-muted-foreground">Classes Attended</p></div>
                <div className="rounded-lg border p-2"><p className="text-lg font-bold">{previewOf.percent == null ? "-" : `${previewOf.percent.toFixed(2)}%`}</p><p className="text-xs text-muted-foreground">Aggregate</p></div>
              </div>
              <table className="w-full text-sm"><thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">Subject</th><th className="py-1 text-right">Marks</th></tr></thead>
                <tbody className="divide-y">{previewOf.marks.map((m) => <tr key={m.name}><td className="py-1.5">{m.name}</td><td className="py-1.5 text-right tabular-nums">{m.absent ? "AB" : `${m.total ?? "-"} / ${m.outOf}`}</td></tr>)}
                  {previewOf.marks.length === 0 && <tr><td colSpan={2} className="py-3 text-center text-muted-foreground">No published Mid marks.</td></tr>}</tbody></table>
              {opts.data && <MessagePreview variables={previewOf.variables} message={opts.data.message} />}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader><DialogTitle>Send WhatsApp Notifications?</DialogTitle><DialogDescription>Each selected student&apos;s parent gets the approved message. This can&apos;t be undone.</DialogDescription></DialogHeader>
          <dl className="grid grid-cols-2 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Mid Examination</dt><dd>MID-{fetched?.midNumber}</dd>
            <dt className="text-muted-foreground">Academic Year</dt><dd>{fetched?.academicYear}</dd>
            <dt className="text-muted-foreground">Semester</dt><dd>{fetched?.semester}</dd>
            <dt className="text-muted-foreground">Sections</dt><dd>{[...new Set(picked.map((r) => r.section))].join(", ")}</dd>
            <dt className="text-muted-foreground">Selected Students</dt><dd>{picked.length}</dd>
            <dt className="text-muted-foreground">Valid WhatsApp Numbers</dt><dd>{picked.filter((r) => r.maskedNumber).length}</dd>
            <dt className="text-muted-foreground">Excluded</dt><dd>{(rows?.length ?? 0) - picked.length}</dd>
          </dl>
          {resend && (
            <div className="space-y-1.5">
              <Label>Reason for Sending Again</Label>
              <Textarea value={resendReason} onChange={(e) => setResendReason(e.target.value)} placeholder="Some selected students were already sent this Mid's report. Say why it is being sent again." />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>Cancel</Button>
            <Button onClick={() => void send()}><Send className="mr-1.5 h-4 w-4" />Confirm and Send</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
