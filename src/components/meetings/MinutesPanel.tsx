"use client";

import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { useState } from "react";
import { Check, Clock3, FileText, Loader2, Pencil, Plus, RotateCcw, Trash2, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/useToast";
import { ApiError, meetingsApi } from "@/lib/meetings/client";
import { dmy, formatDateTime } from "@/lib/utils";
import type { AttendanceMark, Meeting, MeetingRecord, RecordItem, RecordSectionDef, SectionValue } from "@/types/meeting";

// The minutes: attendance + one editor per section of the college's meeting setup (TEXT / LIST / ITEMS), laid out as
// numbered steps. Editable only while `editable` (the server's writeRecord capability); a stale save reloads instead of
// overwriting. Once submitted, `canCorrect` (coordinator / HOD, until closed) opens Correct Minutes: same form, a reason,
// kept in a log.

const MARKS: { v: AttendanceMark; label: string; icon: typeof Check }[] = [
  { v: "PRESENT", label: "Present", icon: Check },
  { v: "ABSENT", label: "Absent", icon: X },
  { v: "EXCUSED", label: "Excused", icon: Clock3 },
];
/** Tinted per DESIGN.md: -50 surface, -200 border, -800 text; the stripe and bar carry the same hue. */
const TONE: Record<AttendanceMark, { pill: string; button: string; stripe: string; bar: string; dot: string }> = {
  PRESENT: { pill: "border-green-200 bg-green-50 text-green-800", button: "border-green-300 bg-green-50 text-green-800", stripe: "border-l-green-400", bar: "bg-green-500", dot: "bg-green-500" },
  ABSENT: { pill: "border-red-200 bg-red-50 text-red-800", button: "border-red-300 bg-red-50 text-red-800", stripe: "border-l-red-400", bar: "bg-red-500", dot: "bg-red-500" },
  EXCUSED: { pill: "border-amber-200 bg-amber-50 text-amber-800", button: "border-amber-300 bg-amber-50 text-amber-800", stripe: "border-l-amber-400", bar: "bg-amber-400", dot: "bg-amber-400" },
};
const HELP: Record<RecordSectionDef["kind"], string> = {
  TEXT: "Write what was discussed and decided.",
  LIST: "One point per line.",
  ITEMS: "Points with an owner and a due date. Action items can link to them.",
};

interface Props {
  meeting: Meeting;
  record: MeetingRecord | null;
  sections: RecordSectionDef[];
  editable: boolean;
  canCorrect?: boolean;
  onChanged: () => void;
}

const initials = (name: string) => name.replace(/\(.*?\)/g, "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

export function MinutesPanel({ meeting, record, sections, editable, canCorrect = false, onChanged }: Props) {
  const { toast } = useToast();
  // `role` shows as a small tag under the name (the name itself stays as stored).
  const leaderRole = meeting.leader?.role === "VICE_PRINCIPAL" ? "Vice Principal" : "Principal";
  const tag = (p: { hod?: boolean; department?: string }, fallback: string) =>
    [p.hod ? "HOD" : fallback, meeting.kind === "LEADERSHIP" ? p.department : ""].filter(Boolean).join(" · ");
  const people: { uid: string; name: string; role?: string }[] = [
    // The owner: the requesting HOD, or (a meeting they called) the Principal / VP.
    { uid: meeting.hodUid, name: meeting.hodName, role: meeting.kind === "LEADERSHIP" ? leaderRole : "HOD" },
    ...(meeting.leader && meeting.leader.uid !== meeting.hodUid ? [{ uid: meeting.leader.uid, name: meeting.leader.name, role: leaderRole }] : []),
    ...(meeting.coordinator ? [{ uid: meeting.coordinator.uid, name: meeting.coordinator.name, role: `Coordinator${meeting.coordinator.hod || meeting.coordinator.department ? ` · ${tag(meeting.coordinator, "")}` : ""}`.replace(/ · $/, "") }] : []),
    ...meeting.participants.map((p) => ({ ...p, role: tag(p, "Faculty") })),
  ];
  const active = sections.filter((s) => s.active);
  const [values, setValues] = useState<Record<string, SectionValue>>(() => record?.sections ?? {});
  const [attendance, setAttendance] = useState<Record<string, AttendanceMark>>(() => record?.attendance ?? {});
  const [busy, setBusy] = useState<"" | "save" | "submit">("");
  // Saved minutes show as text; Edit Minutes opens the form. Nothing saved yet (the first time): the form is open.
  const [editing, setEditing] = useState(editable && !record);
  // Correcting submitted minutes: the form opens with a reason box and one Save Correction button.
  const [correcting, setCorrecting] = useState(false);
  const [reason, setReason] = useState("");
  const correctable = canCorrect && record?.status === "SUBMITTED";

  const text = (k: string) => (typeof values[k] === "string" ? (values[k] as string) : "");
  const lines = (k: string) => (Array.isArray(values[k]) ? (values[k] as unknown[]) : []);
  const put = (k: string, v: SectionValue) => setValues((cur) => ({ ...cur, [k]: v }));
  const reset = () => { setValues(record?.sections ?? {}); setAttendance(record?.attendance ?? {}); setEditing(false); setCorrecting(false); setReason(""); };

  const counts = Object.fromEntries(MARKS.map((m) => [m.v, people.filter((p) => attendance[p.uid] === m.v).length])) as Record<AttendanceMark, number>;
  const unmarked = people.length - counts.PRESENT - counts.ABSENT - counts.EXCUSED;
  const statusLabel = record?.status === "SUBMITTED" ? "Submitted" : record ? "Draft" : "Not Started";
  const statusTone = record?.status === "SUBMITTED" ? TONE.PRESENT.pill : record ? TONE.EXCUSED.pill : "border bg-muted text-muted-foreground";

  async function saveCorrection() {
    if (!reason.trim()) { toast({ variant: "destructive", title: "Enter the reason for the correction." }); return; }
    setBusy("save");
    try {
      await meetingsApi.saveRecord(meeting.id, { sections: values, attendance, rev: record?.rev ?? 0, correctionReason: reason.trim() });
      toast({ title: "Minutes corrected." });
      setEditing(false); setCorrecting(false); setReason("");
      onChanged();
    } catch (e) {
      const stale = e instanceof ApiError && e.stale;
      toast({ variant: "destructive", title: "Unable to correct the minutes.", description: stale ? "Someone else changed the minutes. Reload the page and try again." : (e as Error).message });
    } finally { setBusy(""); }
  }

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
    if (s.kind === "TEXT") return typeof v === "string" && v ? <p className="whitespace-pre-wrap text-sm leading-relaxed">{v}</p> : <Empty />;
    if (s.kind === "LIST") return Array.isArray(v) && v.length ? <NumberedList items={(v as string[]).map((x) => ({ key: x, text: x }))} /> : <Empty />;
    return Array.isArray(v) && v.length ? (
      <NumberedList items={(v as RecordItem[]).map((it) => ({
        key: it.id, text: it.text,
        meta: [it.ownerName, it.date ? `by ${dmy(it.date)}` : ""].filter(Boolean).join(" · "),
      }))} />
    ) : <Empty />;
  };

  return (
    <Card>
      {/* Header: title, status and the one action that opens the form. */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><FileText className="h-4 w-4" /></span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold">Minutes</h3>
              <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${statusTone}`}>{statusLabel}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              {record?.updatedAt ? `Last saved ${formatDateTime(new Date(record.updatedAt))}${record.updatedByName ? ` by ${record.updatedByName}` : ""}` : "Attendance and what was decided, written by the coordinator."}
            </p>
          </div>
        </div>
        {editable && !editing && <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil className="mr-1 h-4 w-4" />Edit Minutes</Button>}
        {!editable && correctable && !editing && <Button size="sm" variant="outline" onClick={() => { setEditing(true); setCorrecting(true); }}><Pencil className="mr-1 h-4 w-4" />Correct Minutes</Button>}
      </div>

      <CardContent className="space-y-5 p-5">
        {/* Step 1: attendance */}
        <section className="overflow-hidden rounded-lg border">
          <div className="space-y-3 border-b bg-muted px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StepTitle n={1} icon={<Users className="h-4 w-4" />} title="Attendance" sub={`${people.length} people`} />
              {editing && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setAttendance((cur) => Object.fromEntries(people.map((p) => [p.uid, cur[p.uid] ?? "PRESENT"])))}>
                    <Check className="mr-1 h-4 w-4" />Mark All Present
                  </Button>
                  {Object.keys(attendance).length > 0 && <Button size="sm" variant="ghost" onClick={() => setAttendance({})}><RotateCcw className="mr-1 h-4 w-4" />Clear</Button>}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {MARKS.map((m) => (
                <span key={m.v} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${TONE[m.v].pill}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${TONE[m.v].dot}`} />{counts[m.v]} {m.label}
                </span>
              ))}
              {unmarked > 0 && <span className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-0.5 text-xs text-muted-foreground"><span className="h-1.5 w-1.5 rounded-full border border-muted-foreground" />{unmarked} Not Marked</span>}
            </div>
            <div className="flex h-1.5 overflow-hidden rounded-full bg-background" aria-hidden>
              {MARKS.map((m) => counts[m.v] > 0 && <span key={m.v} className={TONE[m.v].bar} style={{ width: `${(counts[m.v] / Math.max(people.length, 1)) * 100}%` }} />)}
            </div>
          </div>

          <ul className="grid gap-2 p-3 sm:grid-cols-2">
            {people.map((p) => {
              const mark = attendance[p.uid];
              return (
                <li key={p.uid} className={`flex items-center gap-3 rounded-lg border border-l-4 bg-card px-3 py-2.5 ${mark ? TONE[mark].stripe : "border-l-border"}`}>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">{initials(p.name)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium" title={p.name}>{p.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {p.role}{p.role ? " · " : ""}{mark ? MARKS.find((m) => m.v === mark)?.label : "Not Marked"}
                    </p>
                  </div>
                  {editing ? (
                    <div className="flex shrink-0 gap-1" role="group" aria-label={`Attendance of ${p.name}`}>
                      {MARKS.map((m) => {
                        const on = mark === m.v;
                        const Icon = m.icon;
                        return (
                          <button key={m.v} type="button" aria-pressed={on} aria-label={`${m.label}: ${p.name}`} title={m.label}
                            onClick={() => setAttendance((cur) => ({ ...cur, [p.uid]: m.v }))}
                            className={`flex h-8 w-8 items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? TONE[m.v].button : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
                            <Icon className="h-4 w-4" />
                          </button>
                        );
                      })}
                    </div>
                  ) : mark ? (
                    <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium ${TONE[mark].pill}`}>{MARKS.find((m) => m.v === mark)?.label}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>

        {/* Steps 2..: the college's minutes sections */}
        {active.map((s, idx) => (
          <section key={s.key} className="overflow-hidden rounded-lg border">
            <div className="border-b bg-muted px-4 py-3">
              <StepTitle n={idx + 2} title={`${s.label}${s.required && editing ? " *" : ""}`} sub={editing ? HELP[s.kind] : undefined} />
            </div>
            <div className="p-4">
              {!editing ? readOnlyValue(s) : s.kind === "TEXT" ? (
                <div className="space-y-1">
                  <Textarea rows={6} placeholder="Type the minutes here..." value={text(s.key)} onChange={(e) => put(s.key, e.target.value)} />
                  <p className="text-right text-xs text-muted-foreground tabular-nums">{text(s.key).length} characters</p>
                </div>
              ) : s.kind === "LIST" ? (
                <div className="space-y-2">
                  {(lines(s.key) as string[]).map((l, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <Num n={i + 1} />
                      <Input placeholder={`Point ${i + 1}`} value={l} onChange={(e) => put(s.key, (lines(s.key) as string[]).map((x, j) => (j === i ? e.target.value : x)))} />
                      <Button variant="ghost" size="icon" aria-label="Remove point" onClick={() => put(s.key, (lines(s.key) as string[]).filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  ))}
                  <Button variant="outline" size="sm" onClick={() => put(s.key, [...(lines(s.key) as string[]), ""])}><Plus className="mr-1 h-4 w-4" />Add Point</Button>
                </div>
              ) : (
                <div className="space-y-2">
                  {(lines(s.key) as RecordItem[]).length > 0 && (
                    <div className="hidden gap-2 pl-8 pr-10 text-xs text-muted-foreground sm:grid sm:grid-cols-[1fr_200px_160px]">
                      <span>Point</span><span>Owner</span><span>Due Date</span>
                    </div>
                  )}
                  {(lines(s.key) as RecordItem[]).map((it, i) => {
                    const patch = (p: Partial<RecordItem>) => put(s.key, (lines(s.key) as RecordItem[]).map((x, j) => (j === i ? { ...x, ...p } : x)));
                    return (
                      <div key={it.id || i} className="flex items-start gap-2">
                        <Num n={i + 1} />
                        <div className="grid flex-1 gap-2 sm:grid-cols-[1fr_200px_160px]">
                          <Input placeholder="Point" value={it.text} onChange={(e) => patch({ text: e.target.value })} />
                          <PersonSearchSelect value={it.ownerUid ?? ""} placeholder="No owner" leading={[{ value: "", label: "No owner" }]} options={people.map((p) => ({ value: p.uid, label: p.name }))} onValueChange={(u) => patch({ ownerUid: u || undefined })} />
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
          </section>
        ))}

        {!!record?.corrections?.length && (
          <section className="rounded-lg border p-4">
            <p className="mb-2 text-sm font-semibold">Corrections</p>
            <ol className="space-y-2 border-l pl-3">
              {record.corrections.map((c, i) => (
                <li key={i} className="text-sm">
                  <p>{c.reason}</p>
                  <p className="text-xs text-muted-foreground">{c.byName} · {formatDateTime(new Date(c.at))}</p>
                </li>
              ))}
            </ol>
          </section>
        )}

        {editing && correcting && (
          <section className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/50 p-4">
            <p className="text-sm font-semibold">Reason for the Correction *</p>
            <Textarea rows={2} placeholder="What was wrong in the submitted minutes?" value={reason} onChange={(e) => setReason(e.target.value)} />
          </section>
        )}
      </CardContent>

      {/* Actions stay in reach while scrolling a long form. */}
      {editing && (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t bg-card/95 px-5 py-3 backdrop-blur">
          <p className="text-xs text-muted-foreground">
            {unmarked > 0 ? `${unmarked} still to mark in attendance.` : "Everyone is marked."}
          </p>
          <div className="flex flex-wrap gap-2">
            {(record || correcting) && <Button variant="ghost" disabled={!!busy} onClick={reset}>Cancel</Button>}
            {correcting ? (
              <Button onClick={() => void saveCorrection()} disabled={!!busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save Correction</Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => save(false)} disabled={!!busy}>{busy === "save" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save Draft</Button>
                <Button onClick={() => save(true)} disabled={!!busy}>{busy === "submit" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Submit Minutes</Button>
              </>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

function StepTitle({ n, title, sub, icon }: { n: number; title: string; sub?: string; icon?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{n}</span>
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-sm font-semibold">{icon}{title}</p>
        {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      </div>
    </div>
  );
}

const Num = ({ n }: { n: number }) => (
  <span className="mt-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground">{n}</span>
);

function NumberedList({ items }: { items: { key: string; text: string; meta?: string }[] }) {
  return (
    <ol className="space-y-2">
      {items.map((it, i) => (
        <li key={`${it.key}-${i}`} className="flex gap-2.5 text-sm">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground">{i + 1}</span>
          <span className="min-w-0">{it.text}{it.meta && <span className="block text-xs text-muted-foreground">{it.meta}</span>}</span>
        </li>
      ))}
    </ol>
  );
}

const Empty = () => <p className="text-sm text-muted-foreground">Nothing recorded.</p>;
