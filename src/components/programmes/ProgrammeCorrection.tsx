"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";

interface Klass { classId: string; semester: number; kind: string; department: string; subjectName: string; batches?: string[] }
interface Session { date: string; batch?: string; periodNumber: number; present: number; total: number; lateReason: string; correctedBy: string }
interface Row { id: string; rollNumber: string; name: string; status: string | null; locked: boolean }
interface Sheet { date: string; batch: string; periodNumber: number; posted: boolean; version: number; students: Row[] }

const URL_BASE = "/api/college/programme-attendance/correction";

async function getJson<T>(query: Record<string, string>): Promise<T> {
  const res = await fetch(`${URL_BASE}?${new URLSearchParams(query)}`);
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to load the attendance. Try again.");
  return json;
}
const fail = (err: unknown) => toast({ variant: "destructive", title: (err as Error).message });

// HOD / Principal: correct a Honors / Minor period, or post one nobody marked. Renders nothing without such a class.
export function ProgrammeCorrection() {
  const [classes, setClasses] = useState<Klass[]>([]);
  const [key, setKey] = useState("");
  const [sessions, setSessions] = useState<Session[]>([]);
  const [date, setDate] = useState("");
  const [period, setPeriod] = useState("");
  const [batch, setBatch] = useState("1");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [marks, setMarks] = useState<Record<string, "PRESENT" | "ABSENT">>({});
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const klass = classes.find((k) => `${k.classId}|${k.semester}` === key);

  useEffect(() => {
    getJson<{ classes: Klass[] }>({}).then((j) => setClasses(j.classes)).catch(fail);
  }, []);

  function pick(next: string) {
    setKey(next); setSheet(null); setSessions([]); setBatch("1");
    const k = classes.find((x) => `${x.classId}|${x.semester}` === next);
    if (k) getJson<{ sessions: Session[] }>({ classId: k.classId, semester: String(k.semester) }).then((j) => setSessions(j.sessions)).catch(fail);
  }

  async function open(d: string, p: number, b: string = batch) {
    if (!klass) return;
    setBusy(true); setSheet(null);
    try {
      const j = await getJson<{ posted: boolean; version: number; classNotes: string; students: Row[] }>(
        { classId: klass.classId, semester: String(klass.semester), date: d, periodNumber: String(p), batch: b });
      setSheet({ date: d, periodNumber: p, batch: b, ...j });
      setMarks(Object.fromEntries(j.students.filter((s) => !s.locked).map((s) => [s.id, s.status === "ABSENT" ? "ABSENT" : "PRESENT"])));
      setNotes(j.classNotes); setReason("");
    } catch (err) { fail(err); } finally { setBusy(false); }
  }

  async function save() {
    if (!klass || !sheet) return;
    setBusy(true);
    try {
      const res = await fetch(URL_BASE, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classId: klass.classId, semester: klass.semester, batch: sheet.batch, date: sheet.date, periodNumber: sheet.periodNumber, marks, classNotes: notes, reason, version: sheet.version }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save the attendance. Try again." }); return; }
      toast({ variant: "success", title: "Attendance saved." });
      pick(key);
    } finally { setBusy(false); }
  }

  if (classes.length === 0) return null;

  return (
    <Card><CardContent className="space-y-3 p-4">
      <p className="text-sm font-semibold">Honors / Minor Attendance Correction</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="progClass">Class</Label>
          <select id="progClass" className="h-10 rounded-md border bg-background px-3 text-sm" value={key} onChange={(e) => pick(e.target.value)}>
            <option value="">Select a class</option>
            {classes.map((k) => <option key={`${k.classId}|${k.semester}`} value={`${k.classId}|${k.semester}`}>{k.kind} · {k.subjectName} · {k.department} · Semester {k.semester}</option>)}
          </select>
        </div>
        {klass && (
          <>
            {(klass.batches?.length ?? 0) > 1 && (
              <div className="space-y-1">
                <Label htmlFor="progBatch">Batch</Label>
                <select id="progBatch" className="h-10 rounded-md border bg-background px-3 text-sm" value={batch} onChange={(e) => setBatch(e.target.value)}>
                  {klass.batches!.map((b) => <option key={b} value={b}>Batch {b}</option>)}
                </select>
              </div>
            )}
            <div className="space-y-1"><Label htmlFor="progDate">Date</Label><Input id="progDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="progPeriod">Period</Label><Input id="progPeriod" type="number" min={1} className="w-24" value={period} onChange={(e) => setPeriod(e.target.value)} /></div>
            <Button variant="outline" disabled={busy || !date || !period} onClick={() => void open(date, Number(period))}>Open Period</Button>
          </>
        )}
      </div>

      {klass && !sheet && sessions.length > 0 && (
        <ul className="max-h-60 divide-y overflow-auto rounded-md border text-sm">
          {sessions.map((s) => (
            <li key={`${s.date}-${s.periodNumber}-${s.batch ?? "1"}`} className="flex flex-wrap items-center justify-between gap-2 p-2">
              <span>
                {dmy(s.date)} · Period {s.periodNumber}{(klass.batches?.length ?? 0) > 1 ? ` · Batch ${s.batch ?? "1"}` : ""} · {s.present} of {s.total} present
                {s.lateReason ? ` · Marked late: ${s.lateReason}` : ""}{s.correctedBy ? ` · Corrected by ${s.correctedBy}` : ""}
              </span>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void open(s.date, s.periodNumber, s.batch ?? "1")}>Edit</Button>
            </li>
          ))}
        </ul>
      )}

      {sheet && (
        <div className="space-y-3 rounded-md border p-3">
          <p className="text-sm font-medium">{dmy(sheet.date)} · Period {sheet.periodNumber}{(klass?.batches?.length ?? 0) > 1 ? ` · Batch ${sheet.batch}` : ""} · {sheet.posted ? "Submitted" : "Not posted"}</p>
          <ul className="max-h-72 divide-y overflow-auto text-sm">
            {sheet.students.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                <span><span className="font-mono">{s.rollNumber || "-"}</span> {s.name}</span>
                {s.locked ? <span className="text-xs text-muted-foreground">{s.status === "ON_DUTY" ? "On Duty" : s.status === "PRESENT" ? "Permission - Present" : "Approved Exit - Absent"}</span> : (
                  <label className="flex items-center gap-2 text-xs">
                    {marks[s.id] === "PRESENT" ? "Present" : "Absent"}
                    <Switch checked={marks[s.id] === "PRESENT"} onCheckedChange={(c) => setMarks({ ...marks, [s.id]: c ? "PRESENT" : "ABSENT" })} aria-label={`Present: ${s.name}`} />
                  </label>
                )}
              </li>
            ))}
          </ul>
          <div className="space-y-1"><Label htmlFor="progNotes">Record of the Class Work *</Label><Textarea id="progNotes" rows={2} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="progReason">Reason for Correction *</Label><Textarea id="progReason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
          <div className="flex gap-2">
            <Button disabled={busy || !notes.trim() || !reason.trim()} onClick={() => void save()}>Save Attendance</Button>
            <Button variant="outline" onClick={() => setSheet(null)}>Cancel</Button>
          </div>
        </div>
      )}
    </CardContent></Card>
  );
}
