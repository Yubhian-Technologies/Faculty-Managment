"use client";

import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/useToast";
import { meetingsApi, type ActionInput, type ActionView } from "@/lib/meetings/client";
import { dmy, formatDateTime } from "@/lib/utils";
import type { Meeting, MeetingAction, MeetingRecord, RecordItem } from "@/types/meeting";
import { StatusPill, todayIST } from "./common";

// Action items of one meeting: the coordinator / HOD add, edit, remove and review them; the assignee submits the
// summary of the work (and resubmits after a return). Every button follows the server's per-action `can` flags.

const selectCls = "h-9 w-full rounded-md border bg-background px-2 text-sm";
const blank = (): ActionInput => ({ title: "", details: "", responsibility: "", deadline: "", assigneeUid: "", mappings: [], linkedItemIds: [] });

export function RoundHistory({ a }: { a: Pick<MeetingAction, "rounds"> }) {
  if (a.rounds.length === 0) return null;
  const label = { SUBMITTED: "Submitted", RETURNED: "Returned", ACCEPTED: "Accepted" } as const;
  return (
    <ol className="mt-2 space-y-1.5 border-l-2 pl-3 text-xs">
      {a.rounds.map((r, i) => (
        <li key={i}>
          <span className="font-medium">{label[r.kind]}</span> by {r.byName} · {formatDateTime(new Date(r.at))}{r.late ? " · late" : ""}
          {r.text && <p className="whitespace-pre-wrap text-muted-foreground">{r.text}</p>}
        </li>
      ))}
    </ol>
  );
}

function ActionForm({ meeting, record, initial, onSave, onCancel }: {
  meeting: Meeting; record: MeetingRecord | null; initial: ActionInput; onSave: (v: ActionInput) => Promise<void>; onCancel: () => void;
}) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const assignees = [...(meeting.coordinator ? [meeting.coordinator] : []), ...meeting.participants];
  const items = Object.values(record?.sections ?? {}).flatMap((s) => (Array.isArray(s) ? (s as unknown[]).filter((x): x is RecordItem => typeof x === "object" && x !== null && "id" in x) : []));
  const set = <K extends keyof ActionInput>(k: K, val: ActionInput[K]) => setV((cur) => ({ ...cur, [k]: val }));

  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Label>Action Item</Label><Input value={v.title} onChange={(e) => set("title", e.target.value)} /></div>
        <div><Label>Assigned To</Label>
          <select className={selectCls} value={v.assigneeUid} onChange={(e) => set("assigneeUid", e.target.value)}>
            <option value="">Select faculty</option>
            {assignees.map((p) => <option key={p.uid} value={p.uid}>{p.name}</option>)}
          </select></div>
        <div><Label>Deadline</Label><Input type="date" min={meeting.date} value={v.deadline} onChange={(e) => set("deadline", e.target.value)} /></div>
        <div className="sm:col-span-2"><Label>Responsibility</Label><Textarea rows={2} value={v.responsibility} onChange={(e) => set("responsibility", e.target.value)} /></div>
        <div className="sm:col-span-2"><Label>Details (optional)</Label><Textarea rows={2} value={v.details} onChange={(e) => set("details", e.target.value)} /></div>
      </div>
      <div>
        <Label>Mappings</Label>
        <div className="space-y-1.5">
          {v.mappings.map((m, i) => (
            <div key={i} className="flex gap-2">
              <Input placeholder="Label (e.g. Target)" value={m.label} onChange={(e) => set("mappings", v.mappings.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <Input placeholder="Value" value={m.value} onChange={(e) => set("mappings", v.mappings.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
              <Button variant="ghost" size="icon" aria-label="Remove mapping" onClick={() => set("mappings", v.mappings.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => set("mappings", [...v.mappings, { label: "", value: "" }])}><Plus className="mr-1 h-4 w-4" />Add Mapping</Button>
        </div>
      </div>
      {items.length > 0 && (
        <div>
          <Label>Serves These Points From the Minutes</Label>
          <div className="space-y-1">
            {items.map((it) => (
              <label key={it.id} className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={v.linkedItemIds.includes(it.id)}
                  onChange={(e) => set("linkedItemIds", e.target.checked ? [...v.linkedItemIds, it.id] : v.linkedItemIds.filter((x) => x !== it.id))} />
                <span>{it.text}</span>
              </label>
            ))}
          </div>
        </div>
      )}
      <div className="flex gap-2">
        <Button disabled={busy} onClick={async () => { setBusy(true); try { await onSave(v); } finally { setBusy(false); } }}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save Action Item
        </Button>
        <Button variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
    </div>
  );
}

function ActionCard({ a, meeting, record, onChanged }: { a: ActionView; meeting: Meeting; record: MeetingRecord | null; onChanged: () => void }) {
  const { toast } = useToast();
  const [mode, setMode] = useState<"" | "edit" | "submit" | "return">("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const overdue = a.status !== "ACCEPTED" && a.deadline < todayIST();

  async function run(title: string, fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    try { await fn(); toast({ title: done }); setMode(""); setText(""); onChanged(); }
    catch (e) { toast({ variant: "destructive", title, description: (e as Error).message }); }
    finally { setBusy(false); }
  }

  if (mode === "edit") {
    return <ActionForm meeting={meeting} record={record}
      initial={{ title: a.title, details: a.details, responsibility: a.responsibility, deadline: a.deadline, assigneeUid: a.assigneeUid, mappings: a.mappings, linkedItemIds: a.linkedItemIds }}
      onCancel={() => setMode("")}
      onSave={(v) => run("Unable to save the action item.", () => meetingsApi.editAction(a.id, { ...v, rev: a.rev }), "Action item saved.")} />;
  }

  return (
    <div className="rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{a.title}</p>
          <p className="text-xs text-muted-foreground">{a.assigneeName} · due {dmy(a.deadline)}{overdue ? " · overdue" : ""}</p>
        </div>
        <StatusPill status={a.status} label={undefined} />
      </div>
      <p className="mt-1 whitespace-pre-wrap">{a.responsibility}</p>
      {a.details && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{a.details}</p>}
      {a.mappings.length > 0 && <p className="mt-1 flex flex-wrap gap-1.5">{a.mappings.map((m, i) => <span key={i} className="rounded bg-muted px-1.5 py-0.5 text-xs">{m.label}: {m.value}</span>)}</p>}
      <RoundHistory a={a} />

      {a.can.submit && mode !== "submit" && <Button size="sm" className="mt-2" onClick={() => setMode("submit")}>{a.status === "RETURNED" ? "Revise and Resubmit" : "Submit Work Summary"}</Button>}
      {mode === "submit" && (
        <div className="mt-2 space-y-2">
          <Textarea rows={4} placeholder="Summary of the work done" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => run("Unable to submit the summary.", () => meetingsApi.submitAction(a.id, text), "Summary submitted.")}>Submit</Button>
            <Button size="sm" variant="outline" onClick={() => setMode("")}>Cancel</Button>
          </div>
        </div>
      )}

      {a.can.review && mode !== "return" && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => run("Unable to accept the work.", () => meetingsApi.reviewAction(a.id, { decision: "ACCEPT", rev: a.rev }), "Work accepted.")}>Accept Work</Button>
          <Button size="sm" variant="outline" onClick={() => setMode("return")}>Return With Remark</Button>
        </div>
      )}
      {mode === "return" && (
        <div className="mt-2 space-y-2">
          <Textarea rows={3} placeholder="What needs to be revised" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => run("Unable to return the work.", () => meetingsApi.reviewAction(a.id, { decision: "RETURN", remark: text, rev: a.rev }), "Work returned.")}>Return</Button>
            <Button size="sm" variant="outline" onClick={() => setMode("")}>Cancel</Button>
          </div>
        </div>
      )}

      {(a.can.edit || a.can.remove) && mode === "" && (
        <div className="mt-2 flex gap-2">
          {a.can.edit && <Button size="sm" variant="outline" onClick={() => setMode("edit")}>Edit</Button>}
          {a.can.remove && <Button size="sm" variant="ghost" disabled={busy} onClick={() => confirm("Remove this action item?") && run("Unable to remove the action item.", () => meetingsApi.removeAction(a.id), "Action item removed.")}>Remove</Button>}
        </div>
      )}
    </div>
  );
}

export function ActionsPanel({ meeting, record, actions, canAdd, onChanged }: {
  meeting: Meeting; record: MeetingRecord | null; actions: ActionView[]; canAdd: boolean; onChanged: () => void;
}) {
  const { toast } = useToast();
  const [adding, setAdding] = useState(false);
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">Action Items{meeting.actionTotal > 0 ? ` (${meeting.actionDone}/${meeting.actionTotal} done)` : ""}</CardTitle>
        {canAdd && !adding && <Button size="sm" onClick={() => setAdding(true)}><Plus className="mr-1 h-4 w-4" />Add Action Item</Button>}
      </CardHeader>
      <CardContent className="space-y-3">
        {adding && <ActionForm meeting={meeting} record={record} initial={blank()} onCancel={() => setAdding(false)}
          onSave={async (v) => {
            try { await meetingsApi.addAction(meeting.id, v); toast({ title: "Action item added." }); setAdding(false); onChanged(); }
            catch (e) { toast({ variant: "destructive", title: "Unable to add the action item.", description: (e as Error).message }); }
          }} />}
        {actions.length === 0 && !adding && <p className="text-sm text-muted-foreground">No action items yet.</p>}
        {actions.map((a) => <ActionCard key={a.id} a={a} meeting={meeting} record={record} onChanged={onChanged} />)}
      </CardContent>
    </Card>
  );
}
