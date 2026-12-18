"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, MessageCircle, Pencil, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { toast } from "@/hooks/useToast";
import {
  DEFAULT_TEMPLATES, KIND_LABEL, MESSAGE_KINDS, renderTemplateBody, VIT_TEMPLATE_TEXT, VWU_TEMPLATE_TEXT,
  type MessageKind, type TemplateSetting, type TemplateSettings,
} from "@/lib/whatsapp/rules";

// Super Admin > Settings > WhatsApp Templates - college by college, the same way as HOD WhatsApp Notifications: for
// each automatic message (Period-wise Absence, Consecutive Absence, Weekly Low Attendance, Monthly Statement) the
// college's APPROVED Treeex template - name, Template ID, Channel ID, language, header / message text / footer (the
// preview) and what fills {{1}}, {{2}} ... in order. A message a college hasn't set uses the group default. The
// automatic send goes by Template ID (no name lookup); Send Test uses Template ID + Channel ID.

type Choices = Record<MessageKind, { key: string; label: string; sample: string }[]>;
interface CollegeRow { id: string; name: string; templates: TemplateSettings; updatedByName: string | null; updatedAt: string | null }
const selectClass = "h-9 rounded-md border bg-background px-2 text-sm";

// collegeId: show only that college's row (the college page); without it, every college (older Settings layout).
export function WhatsappTemplatesCard({ collegeId }: { collegeId?: string } = {}) {
  const [rows, setRows] = useState<CollegeRow[] | null>(null);
  const [group, setGroup] = useState<TemplateSettings>({});
  const [choices, setChoices] = useState<Choices | null>(null);
  const [configured, setConfigured] = useState(true);
  const [editing, setEditing] = useState<CollegeRow | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/settings/whatsapp/colleges", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ colleges: CollegeRow[]; group: TemplateSettings; variables: Choices; configured: boolean }>) : null))
      .then((d) => {
        if (!d || cancelled) return;
        setRows(collegeId ? d.colleges.filter((c) => c.id === collegeId) : d.colleges); setGroup(d.group); setChoices(d.variables); setConfigured(d.configured);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [reloadKey, collegeId]);
  if (!rows || !choices) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><MessageCircle className="h-4 w-4" />WhatsApp Templates (Automatic Messages)</CardTitle>
        <CardDescription>
          College by college: each automatic message&apos;s approved Treeex template - Template ID, Channel ID, the approved text and
          what fills each value. Messages are sent by Template ID. Each college&apos;s College Admin switches the messages on and sets the time.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!configured && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">TREEEX_API_KEY is not set on the server, so nothing can be sent yet.</p>}
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <tr><th className="px-3 py-2">College</th>{MESSAGE_KINDS.map((k) => <th key={k} className="px-3 py-2">{KIND_LABEL[k]}</th>)}<th className="px-3 py-2" /></tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-2 font-medium">{c.name}</td>
                  {MESSAGE_KINDS.map((k) => {
                    const own = c.templates[k];
                    return (
                      <td key={k} className="px-3 py-2 text-xs">
                        {own ? (
                          <span className="font-mono">{own.template}{own.templateId ? "" : <span className="ml-1 text-amber-700 dark:text-amber-400">(no ID)</span>}</span>
                        ) : group[k] ? <span className="text-muted-foreground">Default</span> : <span className="text-muted-foreground">-</span>}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right"><Button size="sm" variant="outline" onClick={() => setEditing(c)}><Pencil className="h-3.5 w-3.5 mr-1" />Edit</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
      <Dialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
          {editing && (
            <CollegeTemplatesForm
              key={editing.id}
              college={editing}
              group={group}
              choices={choices}
              onClose={() => setEditing(null)}
              onSaved={() => { setEditing(null); setReloadKey((n) => n + 1); }}
            />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

const blank = (k: MessageKind): TemplateSetting => ({ template: "", languageCode: "en", variables: [...DEFAULT_TEMPLATES[k].variables] });

function CollegeTemplatesForm({ college, group, choices, onClose, onSaved }: {
  college: CollegeRow; group: TemplateSettings; choices: Choices; onClose: () => void; onSaved: () => void;
}) {
  // A message the college hasn't set starts from the group default (or the approved names), unsaved until Save.
  const [form, setForm] = useState<Record<MessageKind, TemplateSetting>>(() => Object.fromEntries(MESSAGE_KINDS.map((k) => [k, college.templates[k] ?? group[k] ?? blank(k)])) as Record<MessageKind, TemplateSetting>);
  const [own, setOwn] = useState<Record<MessageKind, boolean>>(() => Object.fromEntries(MESSAGE_KINDS.map((k) => [k, !!college.templates[k]])) as Record<MessageKind, boolean>);
  const [kind, setKind] = useState<MessageKind>("ABSENT_TODAY");
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<{ to: string; messageId?: string; status?: string; detail?: string }>({ to: "" });
  const [testBusy, setTestBusy] = useState<"" | "send" | "check">("");

  const t = form[kind];
  const set = (patch: Partial<TemplateSetting>) => { setForm({ ...form, [kind]: { ...form[kind], ...patch } }); setOwn({ ...own, [kind]: true }); };
  const move = (i: number, d: -1 | 1) => {
    const v = [...t.variables]; const j = i + d;
    if (j < 0 || j >= v.length) return;
    [v[i], v[j]] = [v[j], v[i]]; set({ variables: v });
  };
  const unused = choices[kind].filter((c) => !t.variables.includes(c.key));
  const samples = t.variables.map((v) => choices[kind].find((c) => c.key === v)?.sample ?? v);

  function useVwu() {
    const vwu = VWU_TEMPLATE_TEXT[kind];
    set({ ...DEFAULT_TEMPLATES[kind], variables: [...DEFAULT_TEMPLATES[kind].variables], ...(vwu ?? {}), templateId: t.templateId, channelId: t.channelId });
  }

  function useVit() {
    const vit = VIT_TEMPLATE_TEXT[kind];
    if (!vit) return;
    set({ ...DEFAULT_TEMPLATES[kind], variables: [...DEFAULT_TEMPLATES[kind].variables], ...vit, channelId: t.channelId });
  }

  async function save(): Promise<boolean> {
    setBusy(true);
    try {
      const templates = Object.fromEntries(MESSAGE_KINDS.filter((k) => own[k] && form[k].template.trim()).map((k) => [k, form[k]]));
      const res = await fetch(`/api/admin/settings/whatsapp/colleges/${encodeURIComponent(college.id)}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ templates }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to save the templates." }); return false; }
      toast({ title: `${college.name}: WhatsApp templates saved.` });
      return true;
    } finally { setBusy(false); }
  }

  async function sendTest() {
    setTestBusy("send");
    try {
      const res = await fetch("/api/admin/settings/whatsapp/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, to: test.to, collegeId: college.id }) });
      const d = (await res.json().catch(() => ({}))) as { messageId?: string; status?: string; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to send the test message." }); return; }
      setTest({ ...test, messageId: d.messageId, status: d.status, detail: undefined });
      toast({ title: "Test message queued. Choose Check Status in a few seconds." });
    } finally { setTestBusy(""); }
  }

  async function checkTest() {
    if (!test.messageId) return;
    setTestBusy("check");
    try {
      const res = await fetch(`/api/admin/settings/whatsapp/test/${encodeURIComponent(test.messageId)}`, { cache: "no-store" });
      const d = (await res.json().catch(() => ({}))) as { message?: { status: string; errorCode: string | null; errorMessage: string | null }; error?: string };
      if (!res.ok || !d.message) { toast({ variant: "destructive", title: d.error ?? "Unable to read the status." }); return; }
      setTest({ ...test, status: d.message.status, detail: d.message.errorCode ? `${d.message.errorCode}: ${d.message.errorMessage ?? ""}` : undefined });
    } finally { setTestBusy(""); }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{college.name}: WhatsApp Templates</DialogTitle>
        <DialogDescription>
          The Template ID and Channel ID come from Treeex (Templates and Channels). The message text is the preview; WhatsApp sends its approved copy.
          Save before sending a test - the test uses the saved template.
        </DialogDescription>
      </DialogHeader>
      <SegmentedTabs options={MESSAGE_KINDS.map((k) => ({ key: k, label: KIND_LABEL[k] }))} value={kind} onChange={(k) => { setKind(k as MessageKind); setTest({ to: test.to }); }} />
      {!own[kind] && <p className="text-xs text-muted-foreground">{group[kind] ? "Uses the group default until you change something here and save." : "Not set for this college yet."}</p>}

      <div className="grid gap-5 md:grid-cols-2">
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={useVwu}>Use Approved VWU Template</Button>{VIT_TEMPLATE_TEXT[kind] && <Button size="sm" variant="outline" onClick={useVit}>Use Approved VIT Template</Button>}</div>
          <div className="space-y-1"><Label htmlFor="wt-name">Template Name</Label><Input id="wt-name" className="font-mono" value={t.template} placeholder="e.g. period_wise_absence_alert_v1" onChange={(e) => set({ template: e.target.value.trim() })} /></div>
          <div className="space-y-1"><Label htmlFor="wt-id">Template ID</Label><Input id="wt-id" className="font-mono" value={t.templateId ?? ""} placeholder="UUID from Treeex > Templates" onChange={(e) => set({ templateId: e.target.value.trim() })} /></div>
          <div className="space-y-1"><Label htmlFor="wt-ch">Channel ID</Label><Input id="wt-ch" className="font-mono" value={t.channelId ?? ""} placeholder="UUID from Treeex > Channels" onChange={(e) => set({ channelId: e.target.value.trim() })} /></div>
          <div className="w-32 space-y-1"><Label htmlFor="wt-lang">Language</Label><Input id="wt-lang" value={t.languageCode} onChange={(e) => set({ languageCode: e.target.value.trim() })} /></div>
          <div className="space-y-1"><Label htmlFor="wt-h">Header</Label><Input id="wt-h" maxLength={60} value={t.header ?? ""} onChange={(e) => set({ header: e.target.value })} /></div>
          <div className="space-y-1">
            <Label htmlFor="wt-b">Message Text (with {"{{1}}"} to {`{{${t.variables.length}}}`})</Label>
            <Textarea id="wt-b" rows={9} className="font-mono text-xs" maxLength={1024} value={t.body ?? ""} onChange={(e) => set({ body: e.target.value })} placeholder="Paste the approved body text" />
          </div>
          <div className="space-y-1"><Label htmlFor="wt-f">Footer</Label><Input id="wt-f" maxLength={60} value={t.footer ?? ""} onChange={(e) => set({ footer: e.target.value })} /></div>
          <div className="space-y-1.5">
            <Label>Values in Order</Label>
            <ol className="space-y-1">
              {t.variables.map((v, i) => (
                <li key={v} className="flex items-center gap-2 text-sm">
                  <span className="w-10 font-mono text-xs text-muted-foreground">{`{{${i + 1}}}`}</span>
                  <span className="flex-1">{choices[kind].find((c) => c.key === v)?.label ?? v}</span>
                  <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Move up" onClick={() => move(i, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                  <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Move down" onClick={() => move(i, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                  <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Remove" onClick={() => set({ variables: t.variables.filter((x) => x !== v) })}><X className="h-3.5 w-3.5" /></Button>
                </li>
              ))}
            </ol>
            {unused.length > 0 && (
              <select className={selectClass} value="" onChange={(e) => e.target.value && set({ variables: [...t.variables, e.target.value] })}>
                <option value="">Add a value...</option>
                {unused.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            )}
          </div>
        </div>

        <div className="space-y-3">
          <p className="text-sm font-medium">Message Preview</p>
          <div className="rounded-xl bg-[#e5ddd5] p-3 dark:bg-zinc-800">
            <div className="rounded-lg bg-white p-3 text-[13px] leading-relaxed text-zinc-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-100">
              {t.header && <p className="mb-2 font-semibold">{t.header}</p>}
              <p className="whitespace-pre-wrap">{t.body ? renderTemplateBody(t.body, samples) : <span className="text-muted-foreground">Paste the approved message text to see the preview.</span>}</p>
              {t.footer && <p className="mt-2 text-xs text-zinc-500">{t.footer}</p>}
            </div>
          </div>
          <div className="space-y-2 rounded-lg border border-dashed p-3">
            <p className="text-sm font-medium">Send Test Message</p>
            <p className="text-xs text-muted-foreground">Sends this college&apos;s saved {KIND_LABEL[kind]} once, with sample values, by Template ID and Channel ID.</p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1"><Label htmlFor="wt-to" className="text-xs">Mobile No</Label><Input id="wt-to" className="w-36" inputMode="numeric" placeholder="10 digits" value={test.to} onChange={(e) => setTest({ ...test, to: e.target.value })} /></div>
              <Button variant="outline" loading={testBusy === "send"} disabled={!test.to} onClick={() => void sendTest()}>Send Test</Button>
              {test.messageId && <Button variant="outline" loading={testBusy === "check"} onClick={() => void checkTest()}>Check Status</Button>}
            </div>
            {test.messageId && <p className="text-sm">Status: <b>{test.status ?? "-"}</b>{test.detail && <span className="ml-2 text-destructive">{test.detail}</span>}</p>}
          </div>
        </div>
      </div>

      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onClose}>Close</Button>
        <Button variant="outline" loading={busy} onClick={() => void save()}>Save</Button>
        <Button loading={busy} onClick={() => void save().then((ok) => { if (ok) onSaved(); })}>Save and Close</Button>
      </DialogFooter>
    </>
  );
}
