"use client";

import { useCallback, useEffect, useState } from "react";
import { MessageCircle, RotateCcw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EditableFields, useEditGate } from "@/components/shared/EditableFields";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { audienceLabel, EMPTY_AUDIENCE, KIND_LABEL, type Audience, type CollegeWhatsappSettings, type MessageKind } from "@/lib/whatsapp/rules";

// Settings > WhatsApp Messages to Parents (lib/whatsapp): the College Admin turns each automatic message on and
// sets when it goes; the Principal / VP see it read-only. Lists the last runs (sent, delivered, failed) with Retry Failed.

interface Run { id: string; kind: MessageKind; date: string; status: string; recipients: number; students: number; noNumber: number; batchStatus: string | null; counts: Record<string, number>; error: string | null; retriedAt: string | null }
interface AudienceOptions { courses: string[]; years: number[]; departments: string[]; combos: { course: string; year: number; branch: string }[] }
interface Data { settings: CollegeWhatsappSettings; canEdit: boolean; configured: boolean; templates: Record<MessageKind, string | null>; runs: Run[]; audienceOptions?: AudienceOptions }

const YEAR_LABEL = ["", "I Year", "II Year", "III Year", "IV Year", "V Year", "VI Year"];

/** "Send To" for one message: Course, Year, Department chips (none ticked = all). Departments follow the picked
 *  courses / years (only those with a class there). */
function AudiencePicker({ value, options, disabled, onChange }: { value: Audience | undefined; options: AudienceOptions; disabled: boolean; onChange: (a: Audience) => void }) {
  const a = value ?? EMPTY_AUDIENCE;
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const depts = [...new Set(options.combos
    .filter((c) => (!a.courses.length || a.courses.includes(c.course)) && (!a.years.length || a.years.includes(c.year)))
    .map((c) => c.branch))].sort();
  const chip = (on: boolean, label: string, onClick: () => void) => (
    <button key={label} type="button" disabled={disabled} onClick={onClick}
      className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors disabled:opacity-60 ${on ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>
      {label}
    </button>
  );
  const row = (title: string, items: React.ReactNode[]) => (
    <div className="flex flex-wrap items-center gap-1.5"><span className="w-24 shrink-0 text-xs text-muted-foreground">{title}</span>{items}</div>
  );
  return (
    <div className="space-y-1.5 rounded-md bg-muted/30 p-2.5">
      <p className="text-xs font-medium">Send To: <span className="font-normal text-muted-foreground">{audienceLabel(a)}</span></p>
      {row("Course", options.courses.map((c) => chip(a.courses.includes(c), c, () => onChange({ ...a, courses: toggle(a.courses, c) }))))}
      {row("Year", options.years.map((y) => chip(a.years.includes(y), YEAR_LABEL[y] ?? `Year ${y}`, () => onChange({ ...a, years: toggle(a.years, y) }))))}
      {row("Department", depts.map((d) => chip(a.departments.includes(d), d, () => onChange({ ...a, departments: toggle(a.departments, d) }))))}
      <p className="text-[11px] text-muted-foreground">None ticked in a row = all of them. A student must match every row that has a tick.</p>
    </div>
  );
}
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const selectClass = "h-9 rounded-md border bg-background px-2 text-sm disabled:opacity-60";
const STATUS: Record<string, string> = { SENT: "Sent", SENDING: "Sending", FAILED: "Not sent", NOTHING_TO_SEND: "Nobody to message" };

export function WhatsappMessagesCard() {
  const [data, setData] = useState<Data | null>(null);
  const [form, setForm] = useState<CollegeWhatsappSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState("");

  const load = useCallback(() => {
    fetch("/api/college/settings/whatsapp-messages", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<Data>) : null))
      .then((d) => { if (d) { setData(d); setForm(d.settings); } })
      .catch(() => undefined);
  }, []);
  useEffect(load, [load]);

  const gate = useEditGate(form, setForm);

  if (!data || !form) return null;
  const edit = data.canEdit;
  const set = <K extends MessageKind>(k: K, patch: Partial<CollegeWhatsappSettings[K]>) => setForm({ ...form, [k]: { ...form[k], ...patch } });

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/college/settings/whatsapp-messages", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to save the WhatsApp settings." }); return; }
      gate.done();
      toast({ variant: "success", title: "WhatsApp settings saved." });
      load();
    } catch { toast({ variant: "destructive", title: "Unable to save the WhatsApp settings. Check the connection and try again." }); }
    finally { setBusy(false); }
  }

  async function retry(id: string) {
    setRetrying(id);
    try {
      const res = await fetch(`/api/college/whatsapp/runs/${encodeURIComponent(id)}/retry`, { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to retry the messages." }); return; }
      toast({ variant: "success", title: "Failed messages sent again. Delivery updates within 15 minutes." });
      load();
    } finally { setRetrying(""); }
  }

  const templateLine = (k: MessageKind) => data.templates[k]
    ? <span className="text-xs text-muted-foreground">Template: <code>{data.templates[k]}</code></span>
    : <span className="text-xs text-amber-700 dark:text-amber-300">No template set yet - the Super Admin adds it in Settings.</span>;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><MessageCircle className="h-4 w-4" />WhatsApp Messages to Parents</CardTitle>
        <CardDescription>Messages go automatically at the time set here: absence alerts once a day, low attendance once a week, the statement once a month. The father&apos;s number is used, else the mother&apos;s, else the guardian&apos;s.{!edit && " Only the College Admin can change these."}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!data.configured && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">The WhatsApp account is not connected on the server yet, so nothing is sent.</p>}

        <EditableFields gate={gate} onSave={() => void save()} saving={busy} canEdit={edit} className="space-y-5">
        <div className="space-y-3 rounded-lg border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3"><Switch checked={form.ABSENT_TODAY.enabled} disabled={!edit} onCheckedChange={(v) => set("ABSENT_TODAY", { enabled: v })} aria-label="Send Student Absent Today" /><span className="text-sm font-medium">{KIND_LABEL.ABSENT_TODAY}</span></div>
            {templateLine("ABSENT_TODAY")}
          </div>
          <p className="text-xs text-muted-foreground">Every day: the parent of each student absent today is told how many classes were missed and which periods and subjects. Only classes whose attendance is posted by this time are counted.</p>
          <div className="flex flex-wrap gap-4">
            <div className="space-y-1"><Label htmlFor="wa-abs-time" className="text-xs">Send At</Label><Input id="wa-abs-time" type="time" className="w-32" value={form.ABSENT_TODAY.time} disabled={!edit} onChange={(e) => set("ABSENT_TODAY", { time: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="wa-abs-min" className="text-xs">Absent For At Least (Periods)</Label><Input id="wa-abs-min" type="number" min={1} max={12} className="w-32" value={form.ABSENT_TODAY.minAbsentPeriods ?? 1} disabled={!edit} onChange={(e) => set("ABSENT_TODAY", { minAbsentPeriods: Number(e.target.value) })} /></div>
          </div>
          {data.audienceOptions && <AudiencePicker value={form.ABSENT_TODAY.audience} options={data.audienceOptions} disabled={!edit} onChange={(v) => set("ABSENT_TODAY", { audience: v })} />}
        </div>

        <div className="space-y-3 rounded-lg border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3"><Switch checked={form.CONSECUTIVE_ABSENCE.enabled} disabled={!edit} onCheckedChange={(v) => set("CONSECUTIVE_ABSENCE", { enabled: v })} aria-label="Send Consecutive Absence Alert" /><span className="text-sm font-medium">{KIND_LABEL.CONSECUTIVE_ABSENCE}</span></div>
            {templateLine("CONSECUTIVE_ABSENCE")}
          </div>
          <p className="text-xs text-muted-foreground">Every day: the parent of each student absent for whole days in a row (every marked period absent) for this many class days is told, once per absence run - a new run after the student returns is told again. Days without posted classes are not counted.</p>
          <div className="flex flex-wrap gap-4">
            <div className="space-y-1"><Label htmlFor="wa-con-time" className="text-xs">Send At</Label><Input id="wa-con-time" type="time" className="w-32" value={form.CONSECUTIVE_ABSENCE.time} disabled={!edit} onChange={(e) => set("CONSECUTIVE_ABSENCE", { time: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="wa-con-days" className="text-xs">Absent For (Days In A Row)</Label><Input id="wa-con-days" type="number" min={2} max={15} className="w-32" value={form.CONSECUTIVE_ABSENCE.days ?? 3} disabled={!edit} onChange={(e) => set("CONSECUTIVE_ABSENCE", { days: Number(e.target.value) })} /></div>
          </div>
          {data.audienceOptions && <AudiencePicker value={form.CONSECUTIVE_ABSENCE.audience} options={data.audienceOptions} disabled={!edit} onChange={(v) => set("CONSECUTIVE_ABSENCE", { audience: v })} />}
        </div>

        <div className="space-y-3 rounded-lg border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3"><Switch checked={form.LOW_ATTENDANCE.enabled} disabled={!edit} onCheckedChange={(v) => set("LOW_ATTENDANCE", { enabled: v })} aria-label="Send Low Attendance" /><span className="text-sm font-medium">{KIND_LABEL.LOW_ATTENDANCE}</span></div>
            {templateLine("LOW_ATTENDANCE")}
          </div>
          <p className="text-xs text-muted-foreground">Once a week: the parent of each student below the required percentage this semester gets the student&apos;s attendance (same counting as the attendance reports).</p>
          <div className="flex flex-wrap gap-4">
            <div className="space-y-1"><Label htmlFor="wa-low-day" className="text-xs">Day</Label><select id="wa-low-day" className={selectClass} value={form.LOW_ATTENDANCE.day ?? 1} disabled={!edit} onChange={(e) => set("LOW_ATTENDANCE", { day: Number(e.target.value) })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></div>
            <div className="space-y-1"><Label htmlFor="wa-low-time" className="text-xs">Send At</Label><Input id="wa-low-time" type="time" className="w-32" value={form.LOW_ATTENDANCE.time} disabled={!edit} onChange={(e) => set("LOW_ATTENDANCE", { time: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="wa-low-th" className="text-xs">Below (%)</Label><Input id="wa-low-th" type="number" min={40} max={95} className="w-28" value={form.LOW_ATTENDANCE.threshold ?? 75} disabled={!edit} onChange={(e) => set("LOW_ATTENDANCE", { threshold: Number(e.target.value) })} /></div>
          </div>
          {data.audienceOptions && <AudiencePicker value={form.LOW_ATTENDANCE.audience} options={data.audienceOptions} disabled={!edit} onChange={(v) => set("LOW_ATTENDANCE", { audience: v })} />}
        </div>

        <div className="space-y-3 rounded-lg border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3"><Switch checked={form.MONTHLY_STATEMENT.enabled} disabled={!edit} onCheckedChange={(v) => set("MONTHLY_STATEMENT", { enabled: v })} aria-label="Send Monthly Attendance Statement" /><span className="text-sm font-medium">{KIND_LABEL.MONTHLY_STATEMENT}</span></div>
            {templateLine("MONTHLY_STATEMENT")}
          </div>
          <p className="text-xs text-muted-foreground">Once a month, for the previous month: every student&apos;s parent gets classes attended out of conducted, the month&apos;s percentage and the semester&apos;s so far. Students with no class that month are left out.</p>
          <div className="flex flex-wrap gap-4">
            <div className="space-y-1"><Label htmlFor="wa-mon-day" className="text-xs">Day Of The Month</Label><Input id="wa-mon-day" type="number" min={1} max={28} className="w-32" value={form.MONTHLY_STATEMENT.dayOfMonth ?? 1} disabled={!edit} onChange={(e) => set("MONTHLY_STATEMENT", { dayOfMonth: Number(e.target.value) })} /></div>
            <div className="space-y-1"><Label htmlFor="wa-mon-time" className="text-xs">Send At</Label><Input id="wa-mon-time" type="time" className="w-32" value={form.MONTHLY_STATEMENT.time} disabled={!edit} onChange={(e) => set("MONTHLY_STATEMENT", { time: e.target.value })} /></div>
          </div>
          {data.audienceOptions && <AudiencePicker value={form.MONTHLY_STATEMENT.audience} options={data.audienceOptions} disabled={!edit} onChange={(v) => set("MONTHLY_STATEMENT", { audience: v })} />}
        </div>

        <div className="space-y-1"><Label htmlFor="wa-who" className="text-xs">Send To</Label>
            <select id="wa-who" className={selectClass} value={form.recipients} disabled={!edit} onChange={(e) => setForm({ ...form, recipients: e.target.value as CollegeWhatsappSettings["recipients"] })}>
              <option value="PARENT">Parent only</option>
              <option value="PARENT_AND_STUDENT">Parent and student</option>
            </select>
        </div>
        </EditableFields>

        {data.runs.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium">Recent Messages</p>
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr>{["Date", "Message", "Students", "Sent To", "Delivered", "Failed", "No Number", "Status", ""].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
                <tbody className="divide-y">
                  {data.runs.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 tabular-nums">{dmy(r.date)}</td>
                      <td className="px-3 py-2">{KIND_LABEL[r.kind] ?? r.kind}</td>
                      <td className="px-3 py-2 tabular-nums">{r.students}</td>
                      <td className="px-3 py-2 tabular-nums">{r.recipients}</td>
                      <td className="px-3 py-2 tabular-nums">{(r.counts.delivered ?? 0) + (r.counts.read ?? 0) || (r.batchStatus ? 0 : "-")}</td>
                      <td className="px-3 py-2 tabular-nums">{r.counts.failed ?? (r.batchStatus ? 0 : "-")}</td>
                      <td className="px-3 py-2 tabular-nums">{r.noNumber}</td>
                      <td className="px-3 py-2 text-xs">{STATUS[r.status] ?? r.status}{r.batchStatus ? ` · ${r.batchStatus}` : ""}{r.error && <span className="block text-destructive">{r.error}</span>}</td>
                      <td className="px-3 py-2 text-right">{edit && (r.counts.failed ?? 0) > 0 && <Button size="sm" variant="outline" loading={retrying === r.id} onClick={() => void retry(r.id)}><RotateCcw className="mr-1 h-3.5 w-3.5" />Retry Failed</Button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
