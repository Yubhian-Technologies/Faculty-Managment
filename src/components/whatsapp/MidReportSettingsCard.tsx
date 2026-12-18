"use client";

import { useEffect, useState } from "react";
import { MessageCircle, Pencil, Plus, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { formatDateTime } from "@/lib/utils";
import { bodyVariableCount, sampleMidReportVariables, type MidReportConfig } from "@/lib/whatsapp/midReportConfig";
import { MAX_MID_REPORT_VARIABLES, MID_REPORT_VALUES, type MidReportValueKey } from "@/lib/whatsapp/midReport";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MessagePreview } from "@/components/whatsapp/hod/MessagePreview";

// Super Admin > Settings > HOD WhatsApp Notifications (attendance + Mid marks to parents): college by college, on / off
// and that college's APPROVED Treeex template (name + Template ID + language), the Channel ID it sends from, and the
// message text HODs see in the preview. Send Test Message proves a college's ids before its HODs use it.

type Row = { collegeId: string; name: string; code: string; config: MidReportConfig; on: boolean };
type Defaults = Omit<MidReportConfig, "enabled" | "updatedAt" | "updatedByName">;
const short = (id: string) => (id ? `${id.slice(0, 8)}…` : "-");

// collegeId: show only that college's row (the college page); without it, every college.
export function MidReportSettingsCard({ collegeId }: { collegeId?: string } = {}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [defaults, setDefaults] = useState<Defaults | null>(null);
  const [vitDefaults, setVitDefaults] = useState<Defaults | null>(null);
  const [configured, setConfigured] = useState(true);
  const [edit, setEdit] = useState<Row | null>(null);
  const [form, setForm] = useState<MidReportConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [test, setTest] = useState<{ to: string; messageId?: string; status?: string; detail?: string }>({ to: "" });
  const [testBusy, setTestBusy] = useState<"" | "send" | "check">("");

  const load = () => fetch("/api/admin/settings/whatsapp-mid-report", { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<{ colleges: Row[]; configured: boolean; defaults: Defaults; vitDefaults?: Defaults }>) : null))
    .then((d) => { if (d) { setRows(collegeId ? d.colleges.filter((c) => c.collegeId === collegeId) : d.colleges); setConfigured(d.configured); setDefaults(d.defaults); setVitDefaults(d.vitDefaults ?? null); } })
    .catch(() => undefined);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [collegeId]);
  if (!rows) return null;

  const open = (r: Row) => { setEdit(r); setForm({ ...r.config }); setTest({ to: "" }); };
  const set = (patch: Partial<MidReportConfig>) => form && setForm({ ...form, ...patch });
  const setVar = (i: number, k: MidReportValueKey) => form && set({ variables: form.variables.map((x, j) => (j === i ? k : x)) });
  // Pasting the approved text with more {{n}} than values adds empty rows to choose (never removes a chosen one).
  const onBody = (body: string) => {
    if (!form) return;
    const n = Math.min(bodyVariableCount(body), MAX_MID_REPORT_VARIABLES);
    const variables = n > form.variables.length ? [...form.variables, ...Array.from({ length: n - form.variables.length }, () => "" as MidReportValueKey)] : form.variables;
    setForm({ ...form, body, variables });
  };

  async function save() {
    if (!edit || !form) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/settings/whatsapp-mid-report/${edit.collegeId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const d = await res.json() as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to save the settings." }); return; }
      toast({ title: `${edit.name}: settings saved.` });
      setEdit(null); void load();
    } finally { setSaving(false); }
  }

  async function sendTest() {
    if (!edit) return;
    setTestBusy("send");
    try {
      const res = await fetch(`/api/admin/settings/whatsapp-mid-report/${edit.collegeId}/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to: test.to }) });
      const d = await res.json() as { messageId?: string; status?: string; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to send the test." }); return; }
      setTest({ ...test, messageId: d.messageId, status: d.status, detail: "" });
      toast({ title: "Test message queued. Check its status in a few seconds." });
    } finally { setTestBusy(""); }
  }
  async function checkTest() {
    if (!test.messageId) return;
    setTestBusy("check");
    try {
      const res = await fetch(`/api/admin/settings/whatsapp/test/${encodeURIComponent(test.messageId)}`, { cache: "no-store" });
      const d = await res.json() as { message?: { status: string; errorCode: string | null; errorMessage: string | null }; error?: string };
      if (!res.ok || !d.message) { toast({ variant: "destructive", title: d.error ?? "Unable to read the status." }); return; }
      setTest({ ...test, status: d.message.status, detail: d.message.errorMessage ? `${d.message.errorMessage}${d.message.errorCode ? ` (${d.message.errorCode})` : ""}` : "" });
    } finally { setTestBusy(""); }
  }

  const savedIds = edit && edit.config.templateId && edit.config.channelId;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><MessageCircle className="h-4 w-4" />HOD WhatsApp Notifications (Attendance &amp; Mid Marks)</CardTitle>
        <CardDescription>
          College by college: switch it on and enter that college&apos;s approved Treeex template and channel. HODs of a college
          that is on get WhatsApp Notifications and send parents the report themselves - nothing is sent automatically.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!configured && <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">The server&apos;s Treeex API key is not set, so no message can be sent until it is.</p>}
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr><th className="px-3 py-2">College</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Template</th><th className="px-3 py-2">Template ID</th><th className="px-3 py-2">Channel ID</th><th className="px-3 py-2">Last Changed</th><th className="px-3 py-2" /></tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.collegeId}>
                  <td className="px-3 py-2 font-medium">{r.name}{r.code && <span className="ml-1 text-xs text-muted-foreground">({r.code})</span>}</td>
                  <td className="px-3 py-2">{r.on ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">On</span> : <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">Off</span>}</td>
                  <td className="px-3 py-2 font-mono text-xs">{r.config.templateName || "-"}</td>
                  <td className="px-3 py-2 font-mono text-xs" title={r.config.templateId}>{short(r.config.templateId)}</td>
                  <td className="px-3 py-2 font-mono text-xs" title={r.config.channelId}>{short(r.config.channelId)}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{r.config.updatedAt ? `${formatDateTime(new Date(r.config.updatedAt))}${r.config.updatedByName ? ` · ${r.config.updatedByName}` : ""}` : "-"}</td>
                  <td className="px-3 py-2"><Button size="sm" variant="outline" onClick={() => open(r)}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>

      <Dialog open={!!edit} onOpenChange={(o) => { if (!o) setEdit(null); }}>
        <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{edit?.name}: HOD WhatsApp Notifications</DialogTitle>
            <DialogDescription>The Template ID and Channel ID come from Treeex (Templates and Channels). The message text is shown to HODs as the preview; WhatsApp sends its approved copy.</DialogDescription>
          </DialogHeader>
          {form && (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-md border p-3">
                  <div><p className="text-sm font-medium">Switched On</p><p className="text-xs text-muted-foreground">HODs of this college see WhatsApp Notifications.</p></div>
                  <Switch checked={form.enabled} onCheckedChange={(v) => set({ enabled: v })} aria-label="Switched on" />
                </div>
                <div className="flex flex-wrap gap-2">
                  {defaults && <Button type="button" variant="outline" size="sm" onClick={() => set({ ...defaults })}>Use Approved VWU Template</Button>}
                  {vitDefaults && <Button type="button" variant="outline" size="sm" onClick={() => set({ ...vitDefaults, channelId: form.channelId })}>Use Approved VIT Template</Button>}
                </div>
                <div className="space-y-1.5"><Label>Template Name</Label><Input value={form.templateName} onChange={(e) => set({ templateName: e.target.value })} placeholder="student_attendance_mid_marks" className="font-mono text-xs" /></div>
                <div className="space-y-1.5"><Label>Template ID</Label><Input value={form.templateId} onChange={(e) => set({ templateId: e.target.value })} placeholder="67febc47-aef4-4536-9c83-78d413e4832c" className="font-mono text-xs" /></div>
                <div className="space-y-1.5"><Label>Channel ID</Label><Input value={form.channelId} onChange={(e) => set({ channelId: e.target.value })} placeholder="618e486b-7d85-442c-8b26-d654e9fc2564" className="font-mono text-xs" /></div>
                <div className="space-y-1.5"><Label>Language</Label><Input value={form.languageCode} onChange={(e) => set({ languageCode: e.target.value })} className="w-28" /></div>
                <div className="space-y-1.5"><Label>Header</Label><Input value={form.header} onChange={(e) => set({ header: e.target.value })} maxLength={60} /></div>
                <div className="space-y-1.5">
                  <Label>Message Text (with {"{{1}}"} to {`{{${form.variables.length}}}`})</Label>
                  <Textarea value={form.body} onChange={(e) => onBody(e.target.value)} rows={10} className="font-mono text-xs" />
                </div>
                <div className="space-y-1.5"><Label>Footer</Label><Input value={form.footer} onChange={(e) => set({ footer: e.target.value })} maxLength={60} /></div>
                <div className="space-y-2 rounded-md border p-3">
                  <p className="text-sm font-medium">Values in the Message</p>
                  <p className="text-xs text-muted-foreground">What fills each {"{{n}}"}, in the order the template was approved.</p>
                  {form.variables.map((k, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="w-12 shrink-0 font-mono text-xs">{`{{${i + 1}}}`}</span>
                      <Select value={k || undefined} onValueChange={(v) => setVar(i, v as MidReportValueKey)}>
                        <SelectTrigger className="h-8 text-xs" aria-label={`Value for {{${i + 1}}}`}><SelectValue placeholder="Choose a value" /></SelectTrigger>
                        <SelectContent>{MID_REPORT_VALUES.map((v) => <SelectItem key={v.key} value={v.key}>{v.label}</SelectItem>)}</SelectContent>
                      </Select>
                      {i === form.variables.length - 1 && form.variables.length > 1 && (
                        <Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={() => set({ variables: form.variables.slice(0, -1) })} aria-label="Remove the last value"><X className="h-4 w-4" /></Button>
                      )}
                    </div>
                  ))}
                  {form.variables.length < MAX_MID_REPORT_VARIABLES && (
                    <Button type="button" size="sm" variant="outline" onClick={() => set({ variables: [...form.variables, "" as MidReportValueKey] })}><Plus className="mr-1 h-3.5 w-3.5" />Add Value</Button>
                  )}
                </div>
              </div>
              <div className="space-y-3">
                <p className="text-sm font-medium">Message Preview</p>
                <MessagePreview variables={sampleMidReportVariables(form.variables)} message={{ header: form.header, body: form.body || "(enter the message text)", footer: form.footer }} />
                <div className="space-y-2 rounded-md border p-3">
                  <p className="text-sm font-medium">Send Test Message</p>
                  <p className="text-xs text-muted-foreground">Sends one message with the sample values using this college&apos;s <b>saved</b> Template ID and Channel ID{savedIds ? "" : " (save them first)"}.</p>
                  <div className="flex gap-2">
                    <Input value={test.to} onChange={(e) => setTest({ to: e.target.value })} placeholder="10-digit mobile number" inputMode="numeric" />
                    <Button type="button" onClick={() => void sendTest()} loading={testBusy === "send"} disabled={!savedIds || !configured}>Send Test</Button>
                  </div>
                  {test.messageId && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span>Status: <b>{test.status}</b>{test.detail ? ` - ${test.detail}` : ""}</span>
                      <Button type="button" size="sm" variant="outline" onClick={() => void checkTest()} loading={testBusy === "check"}>Check Status</Button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
            <Button onClick={() => void save()} loading={saving}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
