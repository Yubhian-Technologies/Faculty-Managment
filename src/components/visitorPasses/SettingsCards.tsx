"use client";

import { useEffect, useState } from "react";
import { DoorOpen, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EditableFields, useEditGate } from "@/components/shared/EditableFields";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import type { VisitorPassSettings } from "@/types/visitorPass";
import { vpApi } from "./client";

// Settings > Visitor Passes (Principal / VP read, College Admin edits): who approves each applicant's pass (or none)
// and WhatsApp on / off. The gates and the longest pass belong to the campus - set by the location Administration
// (LocationVisitorGatesCard on Administration > Settings), shown here read-only.
interface SettingsResponse { settings: VisitorPassSettings; allowed: Record<string, string[]>; stageLabels: Record<string, string>; applicantLabels: Record<string, string>; canEdit: boolean }

export function VisitorPassSettingsCard() {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [form, setForm] = useState<VisitorPassSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    vpApi<SettingsResponse>("/api/college/settings/visitor-pass").then((d) => { setData(d); setForm(d.settings); }).catch(() => undefined);
  }, []);
  const gate = useEditGate(form, setForm);
  if (!data || !form) return null;
  const ro = !data.canEdit;
  const save = async () => {
    setBusy(true);
    try {
      const r = await vpApi<{ settings: VisitorPassSettings }>("/api/college/settings/visitor-pass", "PUT", { routing: form.routing, whatsapp: form.whatsapp });
      setForm(r.settings);
      gate.done();
      toast({ title: "Visitor pass settings saved." });
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><DoorOpen className="h-5 w-5" />Visitor Passes</CardTitle>
        <CardDescription>Who approves a visitor pass asked for by each role. With No Approval the pass is issued at once.{ro ? " Only the College Admin can change these." : ""}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <EditableFields gate={gate} onSave={() => void save()} saving={busy} canEdit={!ro}>
        <div className="divide-y rounded-md border">
          {Object.keys(data.allowed).map((role) => (
            <div key={role} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="font-medium">{data.applicantLabels[role]}</span>
              <select aria-label={`Approver for ${data.applicantLabels[role]}`} disabled={ro} className="h-9 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm"
                value={form.routing[role as keyof VisitorPassSettings["routing"]]}
                onChange={(e) => setForm({ ...form, routing: { ...form.routing, [role]: e.target.value } })}>
                {data.allowed[role].map((s) => <option key={s} value={s}>{data.stageLabels[s]}</option>)}
              </select>
            </div>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm"><Switch checked={form.whatsapp} disabled={ro} onCheckedChange={(v) => setForm({ ...form, whatsapp: v })} />Send the pass to the visitor on WhatsApp</label>
        <p className="text-xs text-muted-foreground break-words">Gates: {form.gates.join(", ")} · Longest pass: {form.maxDays} {form.maxDays === 1 ? "day" : "days"}. These are set by the location Administration for the whole campus.</p>
        {form.updatedByName && <p className="text-xs text-muted-foreground">Last changed by {form.updatedByName}.</p>}
        </EditableFields>
      </CardContent>
    </Card>
  );
}

// Super Admin > Settings: each college's approved Treeex template for Visitor Pass messages.
interface WaConfig { enabled: boolean; templateName: string; templateId: string; channelId: string; languageCode: string; body: string; updatedByName?: string }
const EMPTY: WaConfig = { enabled: false, templateName: "", templateId: "", channelId: "", languageCode: "en", body: "" };

// fixedCollegeId: the college page's college - no picker. Without it, pick a college here.
export function VisitorPassWhatsappCard({ fixedCollegeId }: { fixedCollegeId?: string } = {}) {
  const [colleges, setColleges] = useState<{ id: string; name: string }[]>([]);
  const [pickedId, setCollegeId] = useState("");
  const collegeId = fixedCollegeId ?? pickedId;
  const [form, setForm] = useState<WaConfig>(EMPTY);
  const [vars, setVars] = useState<string[]>([]);
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (fixedCollegeId) return; vpApi<{ colleges: { id: string; name: string }[] }>("/api/admin/colleges").then((d) => setColleges(d.colleges ?? [])).catch(() => undefined); }, [fixedCollegeId]);
  useEffect(() => {
    if (!collegeId) return;
    vpApi<{ config: WaConfig | null; variables: string[] }>(`/api/admin/settings/whatsapp-visitor-pass/${collegeId}`).then((d) => { setForm(d.config ?? EMPTY); setVars(d.variables); }).catch((e) => toast({ variant: "destructive", title: (e as Error).message }));
  }, [collegeId]);
  const set = (k: keyof WaConfig) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    try { await vpApi(`/api/admin/settings/whatsapp-visitor-pass/${collegeId}`, "PUT", form); toast({ title: "Visitor pass WhatsApp template saved." }); }
    catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const test = async () => {
    setBusy(true);
    try { await vpApi(`/api/admin/settings/whatsapp-visitor-pass/${collegeId}/test`, "POST", { to }); toast({ title: "Test message sent." }); }
    catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><MessageCircle className="h-5 w-5" />Visitor Pass WhatsApp</CardTitle>
        <CardDescription>The approved template that sends a visitor their pass link, set college by college. Its values are always in this order: {vars.length ? vars.map((v, i) => `{{${i + 1}}} ${v}`).join(", ") : "{{1}} Visitor name, {{2}} Meeting, {{3}} College, {{4}} Date, {{5}} Time, {{6}} Pass number, {{7}} Pass link"}.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!fixedCollegeId && (
          <select aria-label="College" className="h-10 w-full rounded-md border bg-background px-3 text-sm sm:max-w-sm" value={collegeId} onChange={(e) => setCollegeId(e.target.value)}>
            <option value="">Select a college</option>
            {colleges.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        {collegeId && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="wa-name">Template Name</Label><Input id="wa-name" value={form.templateName} onChange={set("templateName")} placeholder="visitor_pass_v1" /></div>
              <div className="space-y-1.5"><Label htmlFor="wa-lang">Language</Label><Input id="wa-lang" value={form.languageCode} onChange={set("languageCode")} placeholder="en" /></div>
              <div className="space-y-1.5"><Label htmlFor="wa-tid">Template ID</Label><Input id="wa-tid" value={form.templateId} onChange={set("templateId")} /></div>
              <div className="space-y-1.5"><Label htmlFor="wa-cid">Channel ID</Label><Input id="wa-cid" value={form.channelId} onChange={set("channelId")} /></div>
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="wa-body">Message Text (for reference)</Label><Textarea id="wa-body" rows={4} value={form.body} onChange={set("body")} /></div>
            </div>
            <label className="flex items-center gap-2 text-sm"><Switch checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v })} />Send visitor passes on WhatsApp for this college</label>
            <div className="flex flex-wrap items-end gap-2">
              <Button onClick={save} disabled={busy}>Save</Button>
              <Input className="w-44" placeholder="Test mobile no" value={to} onChange={(e) => setTo(e.target.value)} />
              <Button variant="outline" onClick={test} disabled={busy || !to}>Send Test Message</Button>
            </div>
            {form.updatedByName && <p className="text-xs text-muted-foreground">Last changed by {form.updatedByName}.</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
}

// Administration > Settings: the campus gates and the longest a visitor pass may run, for every college here.
export function LocationVisitorGatesCard() {
  const [gates, setGates] = useState("");
  const [maxDays, setMaxDays] = useState(1);
  const [meta, setMeta] = useState<{ canEdit: boolean; updatedByName?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    vpApi<{ settings: { gates: string[]; maxDays: number; updatedByName?: string }; canEdit: boolean }>("/api/location/visitor-pass-settings")
      .then((d) => { setGates(d.settings.gates.join("\n")); setMaxDays(d.settings.maxDays); setMeta({ canEdit: d.canEdit, updatedByName: d.settings.updatedByName }); })
      .catch(() => undefined);
  }, []);
  if (!meta) return null;
  const save = async () => {
    setBusy(true);
    try {
      const r = await vpApi<{ settings: { gates: string[]; maxDays: number; updatedByName?: string } }>("/api/location/visitor-pass-settings", "PUT", { gates: gates.split("\n"), maxDays });
      setGates(r.settings.gates.join("\n")); setMeta({ ...meta, updatedByName: r.settings.updatedByName });
      toast({ title: "Visitor pass gates saved." });
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><DoorOpen className="h-5 w-5" />Visitor Pass Gates</CardTitle>
        <CardDescription>The campus gates where Visitor Pass Admins sit, and the longest a visitor pass may run. Applies to every college at this location.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="lg-gates">Gates (one per line)</Label><Textarea id="lg-gates" rows={4} disabled={!meta.canEdit} value={gates} onChange={(e) => setGates(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="lg-days">Longest Pass (Days)</Label><Input id="lg-days" type="number" min={1} max={7} disabled={!meta.canEdit} value={maxDays} onChange={(e) => setMaxDays(Number(e.target.value))} /></div>
        </div>
        {meta.updatedByName && <p className="text-xs text-muted-foreground">Last changed by {meta.updatedByName}.</p>}
        {meta.canEdit && <Button onClick={save} disabled={busy}>Save</Button>}
      </CardContent>
    </Card>
  );
}
