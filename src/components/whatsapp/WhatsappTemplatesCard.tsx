"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, MessageCircle, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { DEFAULT_TEMPLATES, KIND_LABEL, MESSAGE_KINDS, type MessageKind, type TemplateSetting, type TemplateSettings } from "@/lib/whatsapp/rules";

// Super Admin > Settings > WhatsApp Templates (one Treeex account for all colleges): each automatic message's APPROVED
// template name, language, and what fills {{1}}, {{2}} ... in order. Send Test Message + Check Status prove the
// template end to end (queued -> sent -> delivered) before any college switches it on.

type Choices = Record<MessageKind, { key: string; label: string; sample: string }[]>;
const selectClass = "h-9 rounded-md border bg-background px-2 text-sm";

export function WhatsappTemplatesCard() {
  const [form, setForm] = useState<Record<MessageKind, TemplateSetting> | null>(null);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [configured, setConfigured] = useState(true);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<{ kind: MessageKind; to: string; messageId?: string; status?: string; detail?: string }>({ kind: "ABSENT_TODAY", to: "" });
  const [testBusy, setTestBusy] = useState<"" | "send" | "check">("");

  useEffect(() => {
    fetch("/api/admin/settings/whatsapp", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ templates: TemplateSettings; variables: Choices; configured: boolean }>) : null))
      .then((d) => {
        if (!d) return;
        setChoices(d.variables); setConfigured(d.configured);
        // A message never saved starts from its approved template (name + variable order as registered) - check and save.
        setForm(Object.fromEntries(MESSAGE_KINDS.map((k) => [k, d.templates[k] ?? { ...DEFAULT_TEMPLATES[k], variables: [...DEFAULT_TEMPLATES[k].variables] }])) as Record<MessageKind, TemplateSetting>);
      })
      .catch(() => undefined);
  }, []);
  if (!form || !choices) return null;

  const set = (k: MessageKind, patch: Partial<TemplateSetting>) => setForm({ ...form, [k]: { ...form[k], ...patch } });
  const move = (k: MessageKind, i: number, d: -1 | 1) => {
    const v = [...form[k].variables]; const j = i + d;
    if (j < 0 || j >= v.length) return;
    [v[i], v[j]] = [v[j], v[i]]; set(k, { variables: v });
  };

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/settings/whatsapp", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ templates: form }) });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to save the templates." }); return; }
      toast({ variant: "success", title: "WhatsApp templates saved." });
    } finally { setBusy(false); }
  }

  async function sendTest() {
    setTestBusy("send");
    try {
      const res = await fetch("/api/admin/settings/whatsapp/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: test.kind, to: test.to }) });
      const d = (await res.json().catch(() => ({}))) as { messageId?: string; status?: string; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to send the test message." }); return; }
      setTest({ ...test, messageId: d.messageId, status: d.status, detail: undefined });
      toast({ variant: "success", title: "Test message queued. Choose Check Status in a few seconds." });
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
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><MessageCircle className="h-4 w-4" />WhatsApp Templates</CardTitle>
        <CardDescription>For each automatic message to parents, the template exactly as approved in the WhatsApp (Treeex) account, and what fills each variable in order. Each college&apos;s College Admin switches the messages on and sets the time.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!configured && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">TREEEX_API_KEY is not set on the server, so nothing can be sent yet.</p>}
        {MESSAGE_KINDS.map((k) => {
          const t = form[k];
          const unused = choices[k].filter((c) => !t.variables.includes(c.key));
          return (
            <div key={k} className="space-y-3 rounded-lg border p-4">
              <p className="text-sm font-medium">{KIND_LABEL[k]}</p>
              <div className="flex flex-wrap gap-3">
                <div className="min-w-[14rem] flex-1 space-y-1"><Label htmlFor={`wt-${k}`} className="text-xs">Template Name</Label><Input id={`wt-${k}`} value={t.template} placeholder="e.g. student_absent_alert" onChange={(e) => set(k, { template: e.target.value.trim() })} /></div>
                <div className="w-28 space-y-1"><Label htmlFor={`wl-${k}`} className="text-xs">Language</Label><Input id={`wl-${k}`} value={t.languageCode} onChange={(e) => set(k, { languageCode: e.target.value.trim() })} /></div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Variables in Order</Label>
                {t.variables.length === 0 && <p className="text-xs text-muted-foreground">None yet. Add them in the order of {"{{1}}"}, {"{{2}}"} ... in the approved template.</p>}
                <ol className="space-y-1">
                  {t.variables.map((v, i) => (
                    <li key={v} className="flex items-center gap-2 text-sm">
                      <span className="w-10 font-mono text-xs text-muted-foreground">{`{{${i + 1}}}`}</span>
                      <span className="flex-1">{choices[k].find((c) => c.key === v)?.label ?? v}</span>
                      <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Move up" onClick={() => move(k, i, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Move down" onClick={() => move(k, i, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Remove" onClick={() => set(k, { variables: t.variables.filter((x) => x !== v) })}><X className="h-3.5 w-3.5" /></Button>
                    </li>
                  ))}
                </ol>
                {unused.length > 0 && (
                  <select className={selectClass} value="" onChange={(e) => e.target.value && set(k, { variables: [...t.variables, e.target.value] })}>
                    <option value="">Add a variable...</option>
                    {unused.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                  </select>
                )}
              </div>
            </div>
          );
        })}
        <div className="flex justify-end"><Button loading={busy} onClick={() => void save()}>Save Templates</Button></div>

        <div className="space-y-3 rounded-lg border border-dashed p-4">
          <p className="text-sm font-medium">Send Test Message</p>
          <p className="text-xs text-muted-foreground">Sends the saved template once to one number with sample values. Queued is not delivered: choose Check Status to follow it.</p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1"><Label className="text-xs">Message</Label><select className={selectClass} value={test.kind} onChange={(e) => setTest({ kind: e.target.value as MessageKind, to: test.to })}>{MESSAGE_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></div>
            <div className="space-y-1"><Label htmlFor="wa-test-to" className="text-xs">Mobile No</Label><Input id="wa-test-to" className="w-40" inputMode="numeric" placeholder="10 digits" value={test.to} onChange={(e) => setTest({ ...test, to: e.target.value })} /></div>
            <Button variant="outline" loading={testBusy === "send"} disabled={!test.to} onClick={() => void sendTest()}>Send Test</Button>
            {test.messageId && <Button variant="outline" loading={testBusy === "check"} onClick={() => void checkTest()}>Check Status</Button>}
          </div>
          {test.messageId && <p className="text-sm">Status: <b>{test.status ?? "-"}</b>{test.detail && <span className="ml-2 text-destructive">{test.detail}</span>}<span className="ml-2 text-xs text-muted-foreground">Message ID {test.messageId}</span></p>}
        </div>
      </CardContent>
    </Card>
  );
}
