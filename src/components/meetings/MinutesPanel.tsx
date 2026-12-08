"use client";

import { useState } from "react";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/useToast";
import { ApiError, meetingsApi } from "@/lib/meetings/client";
import { dmy, formatDateTime } from "@/lib/utils";
import type { AttendanceMark, Meeting, MeetingRecord, RecordItem, RecordSectionDef, SectionValue } from "@/types/meeting";

// The minutes: attendance + one editor per section of the college's meeting setup (TEXT / LIST / ITEMS).
// Editable only while `editable` (the server's writeRecord capability); a stale save reloads instead of overwriting.

const MARKS: { v: AttendanceMark; label: string }[] = [{ v: "PRESENT", label: "Present" }, { v: "ABSENT", label: "Absent" }, { v: "EXCUSED", label: "Excused" }];
const selectCls = "h-9 rounded-md border bg-background px-2 text-sm";
const MARK_ON: Record<AttendanceMark, string> = { PRESENT: "bg-green-100 text-green-800", ABSENT: "bg-red-100 text-red-800", EXCUSED: "bg-amber-100 text-amber-800" };

interface Props {
  meeting: Meeting;
  record: MeetingRecord | null;
  sections: RecordSectionDef[];
  editable: boolean;
  onChanged: () => void;
}

export function MinutesPanel({ meeting, record, sections, editable, onChanged }: Props) {
  const { toast } = useToast();
  const people = [{ uid: meeting.hodUid, name: `${meeting.hodName} (HOD)` }, ...(meeting.coordinator ? [{ uid: meeting.coordinator.uid, name: `${meeting.coordinator.name} (Coordinator)` }] : []), ...meeting.participants];
  const active = sections.filter((s) => s.active);
  const [values, setValues] = useState<Record<string, SectionValue>>(() => record?.sections ?? {});
  const [attendance, setAttendance] = useState<Record<string, AttendanceMark>>(() => record?.attendance ?? {});
  const [busy, setBusy] = useState<"" | "save" | "submit">("");
  // Saved minutes show as text; Edit Minutes opens the form. Nothing saved yet (the first time): the form is open.
  const [editing, setEditing] = useState(editable && !record);

  const text = (k: string) => (typeof values[k] === "string" ? (values[k] as string) : "");
  const lines = (k: string) => (Array.isArray(values[k]) ? (values[k] as unknown[]) : []);
  const put = (k: string, v: SectionValue) => setValues((cur) => ({ ...cur, [k]: v }));

  async function save(submit: boolean) {
    if (submit && !confirm("Submit the minutes? Action items can still be added afterwards, but the minutes become read-only.")) return;
    setBusy(submit ? "submit" : "save");
    try {
      await meetingsApi.saveRecord(meeting.id, { sections: values, attendance, rev: record?.rev ?? 0, submit });
      toast({ title: submit ? "Minutes submitted." : "Draft saved." });
      setEditing(false);
      onChanged();
    } catch (e) {
      const stale = e instanceof ApiError && e.stale;
      toast({ variant: "destructive", title: submit ? "Unable to submit the minutes." : "Unable to save the draft.", description: stale ? "Someone else changed the minutes. Reload the page and try again." : (e as Error).message });
    } finally { setBusy(""); }
  }

  const readOnlyValue = (s: RecordSectionDef) => {
    const v = values[s.key];
    if (s.kind === "TEXT") return typeof v === "string" && v ? <p className="whitespace-pre-wrap text-sm">{v}</p> : <Empty />;
    if (s.kind === "LIST") return Array.isArray(v) && v.length ? <ul className="list-disc space-y-0.5 pl-5 text-sm">{(v as string[]).map((x, i) => <li key={i}>{x}</li>)}</ul> : <Empty />;
    return Array.isArray(v) && v.length ? (
      <ul className="space-y-1 text-sm">{(v as RecordItem[]).map((it) => <li key={it.id}>{it.text}{it.ownerName ? <span className="text-muted-foreground"> - {it.ownerName}</span> : null}{it.date ? <span className="text-muted-foreground"> - by {dmy(it.date)}</span> : null}</li>)}</ul>
    ) : <Empty />;
  };

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">Minutes{record?.status === "SUBMITTED" ? " (Submitted)" : ""}</CardTitle>
        {editable && !editing && <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil className="mr-1 h-4 w-4" />Edit Minutes</Button>}
      </CardHeader>
      <CardContent className="space-y-6">
        <div>
          <p className="mb-2 text-sm font-semibold">Attendance</p>
          <div className="grid gap-2 md:grid-cols-2">
            {people.map((p) => (
              <div key={p.uid} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                <span className="min-w-0 truncate">{p.name}</span>
                {editing ? (
                  <div className="inline-flex overflow-hidden rounded-md border" role="group" aria-label={`Attendance of ${p.name}`}>
                    {MARKS.map((m) => (
                      <button key={m.v} type="button" onClick={() => setAttendance((cur) => ({ ...cur, [p.uid]: m.v }))}
                        className={`px-2.5 py-1 text-xs font-medium transition-colors ${attendance[p.uid] === m.v ? MARK_ON[m.v] : "bg-background text-muted-foreground hover:bg-muted"}`}>{m.label}</button>
                    ))}
                  </div>
                ) : attendance[p.uid]
                  ? <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${MARK_ON[attendance[p.uid]]}`}>{MARKS.find((m) => m.v === attendance[p.uid])?.label}</span>
                  : <span className="text-xs text-muted-foreground">Not marked</span>}
              </div>
            ))}
          </div>
        </div>

        {active.map((s) => (
          <div key={s.key}>
            <p className="mb-1.5 text-sm font-semibold">{s.label}{s.required && editing ? " *" : ""}</p>
            {!editing ? readOnlyValue(s) : s.kind === "TEXT" ? (
              <Textarea rows={6} value={text(s.key)} onChange={(e) => put(s.key, e.target.value)} />
            ) : s.kind === "LIST" ? (
              <div className="space-y-1.5">
                {(lines(s.key) as string[]).map((l, i) => (
                  <div key={i} className="flex gap-2">
                    <Input value={l} onChange={(e) => put(s.key, (lines(s.key) as string[]).map((x, j) => (j === i ? e.target.value : x)))} />
                    <Button variant="ghost" size="icon" aria-label="Remove point" onClick={() => put(s.key, (lines(s.key) as string[]).filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                ))}
                <Button variant="outline" size="sm" onClick={() => put(s.key, [...(lines(s.key) as string[]), ""])}><Plus className="mr-1 h-4 w-4" />Add Point</Button>
              </div>
            ) : (
              <div className="space-y-2">
                {(lines(s.key) as RecordItem[]).map((it, i) => {
                  const patch = (p: Partial<RecordItem>) => put(s.key, (lines(s.key) as RecordItem[]).map((x, j) => (j === i ? { ...x, ...p } : x)));
                  return (
                    <div key={it.id || i} className="flex gap-2">
                      <div className="grid flex-1 gap-2 sm:grid-cols-[1fr_180px_150px]">
                        <Input placeholder="Point" value={it.text} onChange={(e) => patch({ text: e.target.value })} />
                        <select className={selectCls} value={it.ownerUid ?? ""} onChange={(e) => patch({ ownerUid: e.target.value || undefined })}>
                          <option value="">No owner</option>
                          {people.map((p) => <option key={p.uid} value={p.uid}>{p.name}</option>)}
                        </select>
                        <Input type="date" value={it.date ?? ""} onChange={(e) => patch({ date: e.target.value || undefined })} />
                      </div>
                      <Button variant="ghost" size="icon" aria-label="Remove point" onClick={() => put(s.key, (lines(s.key) as RecordItem[]).filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  );
                })}
                <Button variant="outline" size="sm" onClick={() => put(s.key, [...(lines(s.key) as RecordItem[]), { id: "", text: "" }])}><Plus className="mr-1 h-4 w-4" />Add Point</Button>
              </div>
            )}
          </div>
        ))}

        {record?.updatedAt && <p className="text-xs text-muted-foreground">Last saved {formatDateTime(new Date(record.updatedAt))}{record.updatedByName ? ` by ${record.updatedByName}` : ""}.</p>}
        {editing && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => save(false)} disabled={!!busy}>{busy === "save" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save Draft</Button>
            <Button onClick={() => save(true)} disabled={!!busy}>{busy === "submit" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Submit Minutes</Button>
            {record && <Button variant="ghost" disabled={!!busy} onClick={() => { setValues(record.sections ?? {}); setAttendance(record.attendance ?? {}); setEditing(false); }}>Cancel</Button>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const Empty = () => <p className="text-sm text-muted-foreground">Nothing recorded.</p>;
