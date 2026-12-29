"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/useToast";
import { meetingsApi } from "@/lib/meetings/client";
import type { Meeting, MeetingConfig, MeetingMode } from "@/types/meeting";
import { todayIST } from "./common";
import { StateView } from "./StateView";

// HOD > Meetings > New Request. The meeting types, their extra fields and the agenda template come from the college's
// meeting setup; the request goes to the Principal and the Vice Principal together. With `initial` it edits that meeting
// (the type stays; a new date / time goes back to the Principal / VP for a decision).

const selectCls = "h-9 w-full rounded-md border bg-background px-3 text-sm";

export function RequestForm({ detailHref, onCancel, initial, onSaved, asLeadership = false }: {
  detailHref: (id: string) => string; onCancel: () => void; initial?: Meeting; onSaved?: () => void;
  /** The Principal / VP call the meeting themselves: no approval; HODs and faculty of any department are invited next. */
  asLeadership?: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [config, setConfig] = useState<MeetingConfig | null>(null);
  const [typeId, setTypeId] = useState(initial?.typeId ?? "");
  const [f, setF] = useState(initial
    ? { title: initial.title, purpose: initial.purpose, date: initial.date, startTime: initial.startTime, endTime: initial.endTime, mode: initial.mode, venue: initial.venue, link: initial.link }
    : { title: "", purpose: "", date: "", startTime: "", endTime: "", mode: "IN_PERSON" as MeetingMode, venue: "", link: "" });
  const [extra, setExtra] = useState<Record<string, string>>(initial?.extra ?? {});
  const [agenda, setAgenda] = useState<{ title: string; notes: string }[]>(
    initial?.agenda.length ? initial.agenda.map((a) => ({ title: a.title, notes: a.notes ?? "" })) : [{ title: "", notes: "" }],
  );
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    meetingsApi.config()
      .then((c) => { setConfig(c); if (initial) return; const t = c.types.find((x) => x.active); if (t) pickType(t.id, c); })
      .catch((e: Error) => setLoadError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pickType(id: string, c = config) {
    setTypeId(id);
    setExtra({});
    const t = c?.types.find((x) => x.id === id);
    if (t?.agendaTemplate.length) setAgenda(t.agendaTemplate.map((title) => ({ title, notes: "" })));
  }

  const type = config?.types.find((t) => t.id === typeId);
  const timeChanged = !!initial && (f.date !== initial.date || f.startTime !== initial.startTime || f.endTime !== initial.endTime);
  const set = (k: keyof typeof f, v: string) => setF((cur) => ({ ...cur, [k]: v }));

  async function submit() {
    setBusy(true);
    try {
      if (initial) {
        await meetingsApi.edit(initial.id, { ...f, extra, agenda: agenda.filter((a) => a.title.trim()), rev: initial.rev });
        toast({ title: timeChanged ? "Meeting updated. The new time waits for the Principal / Vice Principal." : "Meeting updated." });
        setBusy(false);
        onSaved?.();
        return;
      }
      const { meeting } = await meetingsApi.create({ ...f, typeId, extra, agenda: agenda.filter((a) => a.title.trim()), ...(asLeadership ? { asLeadership: true } : {}) });
      toast({ title: asLeadership ? "Meeting created. Now choose the coordinator and who attends." : "Meeting request sent." });
      router.push(detailHref(meeting.id));
    } catch (e) {
      toast({ variant: "destructive", title: initial ? "Unable to update the meeting." : "Unable to send the request.", description: (e as Error).message });
      setBusy(false);
    }
  }

  if (loadError) return <StateView picture="error" title="Unable to load the meeting types." description={loadError} action={<Button variant="outline" onClick={onCancel}>Back</Button>} />;
  if (!config) return <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {initial
          ? timeChanged && initial.kind !== "LEADERSHIP" ? "You changed the date or time: the meeting goes back to the Principal / Vice Principal for a decision." : "Changes are shared with everyone on the meeting."
          : asLeadership ? "No approval is needed. After creating it, choose the coordinator and invite HODs and faculty of any department."
          : "The Principal and the Vice Principal both receive it; the first to respond decides."}
      </p>
      <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader><CardTitle className="text-base">Meeting</CardTitle></CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <div><Label>Meeting Type</Label>
            <select className={selectCls} value={typeId} disabled={!!initial} onChange={(e) => pickType(e.target.value)}>
              {initial && !config.types.some((t) => t.id === initial.typeId && t.active) && <option value={initial.typeId}>{initial.typeName}</option>}
              {config.types.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select></div>
          <div><Label>Title</Label><Input value={f.title} onChange={(e) => set("title", e.target.value)} /></div>
          <div className="sm:col-span-2"><Label>Purpose</Label><Textarea rows={2} value={f.purpose} onChange={(e) => set("purpose", e.target.value)} /></div>
          <div><Label>Date</Label><Input type="date" min={todayIST()} value={f.date} onChange={(e) => set("date", e.target.value)} /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><Label>Start Time</Label><Input type="time" value={f.startTime} onChange={(e) => set("startTime", e.target.value)} /></div>
            <div><Label>End Time</Label><Input type="time" value={f.endTime} onChange={(e) => set("endTime", e.target.value)} /></div>
          </div>
          <div><Label>Mode</Label>
            <select className={selectCls} value={f.mode} onChange={(e) => set("mode", e.target.value)}>
              <option value="IN_PERSON">In Person</option><option value="ONLINE">Online</option>
            </select></div>
          {f.mode === "IN_PERSON"
            ? <div><Label>Venue</Label><Input value={f.venue} onChange={(e) => set("venue", e.target.value)} /></div>
            : <div><Label>Meeting Link</Label><Input placeholder="https://" value={f.link} onChange={(e) => set("link", e.target.value)} /></div>}
          {type?.fields.map((fld) => (
            <div key={fld.key}><Label>{fld.label}{fld.required ? " *" : ""}</Label>
              <Input value={extra[fld.key] ?? ""} onChange={(e) => setExtra((cur) => ({ ...cur, [fld.key]: e.target.value }))} /></div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">Agenda</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {agenda.map((a, i) => (
            <div key={i} className="flex gap-2">
              <div className="grid flex-1 gap-2 sm:grid-cols-2">
                <Input placeholder={`Point ${i + 1}`} value={a.title} onChange={(e) => setAgenda((cur) => cur.map((x, j) => j === i ? { ...x, title: e.target.value } : x))} />
                <Input placeholder="Notes (optional)" value={a.notes} onChange={(e) => setAgenda((cur) => cur.map((x, j) => j === i ? { ...x, notes: e.target.value } : x))} />
              </div>
              <Button variant="ghost" size="icon" aria-label="Remove point" onClick={() => setAgenda((cur) => cur.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => setAgenda((cur) => [...cur, { title: "", notes: "" }])}><Plus className="mr-1 h-4 w-4" />Add Point</Button>
        </CardContent>
      </Card>
      </div>
      <div className="flex gap-2">
        <Button onClick={submit} disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{initial ? "Save Changes" : asLeadership ? "Create Meeting" : "Send Request"}</Button>
        <Button variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
    </div>
  );
}
