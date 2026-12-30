"use client";

import { sortStudentsForList } from "@/lib/students/listOrder";
import { lockTagOf, type LockTag } from "@/lib/studentAttendance/lockTag";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Lock } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { checkedMeaningFor, defaultFillFor, type AttendanceMode } from "@/lib/studentAttendance/markMode";
import type { StudentAttendanceMark, StudentAttendanceSession } from "@/types";

// Department Office editing of one class's student attendance, on the Edit Attendance tab: the same grid the
// faculty marks in (Check Absentees / Check Presentees, one switch per period, one switch for all periods of
// the card), opened on the saved marks. Opening a period (POST office-correction) makes no change; every save
// (PATCH office-correction/[id]) needs the reason and is audited. Allowed once the period has ended.

export interface EditablePeriod {
  assignmentId: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
}

type Mark = StudentAttendanceMark | null;

const sessionKey = (p: { assignmentId: string; periodNumber: number }) => `${p.assignmentId}_${p.periodNumber}`;

export function OfficeAttendanceEditor({ facultyId, date, subjectName, sectionLabel, periods, onDone, onCancel }: {
  facultyId: string;
  date: string;
  subjectName: string;
  sectionLabel: string;
  /** The consecutive periods (and/or grouped elective sections) of one class shown on the card, in order. */
  periods: EditablePeriod[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [sessions, setSessions] = useState<Record<string, StudentAttendanceSession>>({});
  const [roster, setRoster] = useState<{ studentId: string; name: string; rollNumber: string }[]>([]);
  const [draft, setDraft] = useState<Record<string, Record<number, Mark>>>({});
  const [mode, setMode] = useState<AttendanceMode | null>("ABSENTEES");
  const [classNotes, setClassNotes] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  // The row last touched stays highlighted (touch screens have no hover), so the Reg No. on the left is not mixed up with another row.
  const [activeRow, setActiveRow] = useState<string | null>(null);

  const periodColumns = useMemo(() => {
    const map = new Map<number, EditablePeriod>();
    for (const p of periods) if (!map.has(p.periodNumber)) map.set(p.periodNumber, p);
    return [...map.values()].sort((a, b) => a.periodNumber - b.periodNumber);
  }, [periods]);
  const periodNumbers = periodColumns.map((p) => p.periodNumber);

  // Cells an approved Day Scholar gate pass has locked ABSENT ("studentId:periodNumber"): shown as a tag, left out of every
  // change and of the save. The server refuses a change to them anyway.
  // A Unit Permission locks it too (Absent until the unit marks the student Present).
  const lockedCells = useMemo(() => {
    const out = new Map<string, LockTag>();
    for (const sess of Object.values(sessions)) for (const e of sess.entries) if (e.locked) out.set(`${e.studentId}:${sess.periodNumber}`, lockTagOf(e));
    return out;
  }, [sessions]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const loaded = await Promise.all(periods.map(async (p) => {
          const res = await fetch("/api/college/student-attendance/office-correction", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ facultyId, assignmentId: p.assignmentId, date, periodNumber: p.periodNumber }),
          });
          const json = (await res.json()) as { session?: StudentAttendanceSession; error?: string };
          if (!res.ok || !json.session) throw new Error(json.error ?? `Unable to open period ${p.periodNumber}`);
          return [sessionKey(p), p.periodNumber, json.session] as const;
        }));
        if (cancelled) return;
        const byKey = Object.fromEntries(loaded.map(([k, , s]) => [k, s])) as Record<string, StudentAttendanceSession>;
        const studentMap = new Map<string, { studentId: string; name: string; rollNumber: string }>();
        const byPeriodList = new Map<number, StudentAttendanceSession[]>();
        for (const [, pn, sess] of loaded) {
          const list = byPeriodList.get(pn) ?? [];
          list.push(sess);
          byPeriodList.set(pn, list);
          for (const e of sess.entries) {
            if (!studentMap.has(e.studentId)) studentMap.set(e.studentId, { studentId: e.studentId, name: e.name, rollNumber: e.rollNumber });
          }
        }
        const nextDraft: Record<string, Record<number, Mark>> = {};
        for (const studentId of studentMap.keys()) {
          nextDraft[studentId] = {};
          for (const pn of periodNumbers) {
            const entry = (byPeriodList.get(pn) ?? []).flatMap((s) => s.entries).find((x) => x.studentId === studentId);
            nextDraft[studentId][pn] = entry?.status ?? defaultFillFor("ABSENTEES");
          }
        }
        setSessions(byKey);
        setRoster(sortStudentsForList([...studentMap.values()]));
        setDraft(nextDraft);
        setClassNotes(Object.values(byKey).find((s) => s.classNotes)?.classNotes ?? "");
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Unable to open attendance");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // Opened once per card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Periods nobody has submitted yet start from the mode's default fill, like the faculty's own page; a period
  // that already has saved marks keeps them whatever the mode.
  function pickMode(next: AttendanceMode, checked: boolean) {
    if (!checked) { setMode((prev) => (prev === next ? null : prev)); return; }
    setMode(next);
    setDraft((prev) => {
      const out: Record<string, Record<number, Mark>> = {};
      for (const [studentId, marks] of Object.entries(prev)) {
        out[studentId] = { ...marks };
        for (const n of periodNumbers) {
          const sess = Object.values(sessions).find((s) => s.periodNumber === n && s.entries.some((e) => e.studentId === studentId));
          if (marks[n] !== "ON_DUTY" && !lockedCells.has(`${studentId}:${n}`) && sess?.status !== "SUBMITTED") out[studentId][n] = defaultFillFor(next);
        }
      }
      return out;
    });
  }

  function setCell(studentId: string, periodNumber: number, status: Mark) {
    setDraft((prev) => (prev[studentId]?.[periodNumber] === "ON_DUTY" || lockedCells.has(`${studentId}:${periodNumber}`) ? prev : { ...prev, [studentId]: { ...prev[studentId], [periodNumber]: status } }));
  }

  function setRow(studentId: string, status: StudentAttendanceMark) {
    setDraft((prev) => {
      const marks = { ...prev[studentId] };
      for (const n of periodNumbers) if (marks[n] !== "ON_DUTY" && !lockedCells.has(`${studentId}:${n}`)) marks[n] = status;
      return { ...prev, [studentId]: marks };
    });
  }

  const meaning = checkedMeaningFor(mode);
  const opposite: StudentAttendanceMark = meaning === "PRESENT" ? "ABSENT" : "PRESENT";
  const canSave = !isSaving && !!mode && classNotes.trim().length > 0 && reason.trim().length > 0 && roster.length > 0;

  async function save() {
    setIsSaving(true);
    const failed: string[] = [];
    for (const p of periods) {
      const session = sessions[sessionKey(p)];
      if (!session) continue;
      // On Duty students and gate pass locks are locked and left out of the update.
      const entries = session.entries
        .filter((e) => draft[e.studentId]?.[p.periodNumber] !== "ON_DUTY" && !lockedCells.has(`${e.studentId}:${p.periodNumber}`))
        .map((e) => ({ studentId: e.studentId, status: draft[e.studentId]?.[p.periodNumber] ?? null }));
      try {
        const res = await fetch(`/api/college/student-attendance/office-correction/${session.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entries, classNotes: classNotes.trim(), reason: reason.trim(), submit: true }),
        });
        if (!res.ok) failed.push(`Period ${p.periodNumber}: ${((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Unable to save"}`);
      } catch {
        failed.push(`Period ${p.periodNumber}: Network error`);
      }
    }
    setIsSaving(false);
    if (failed.length === 0) {
      toast({ variant: "success", title: `Attendance saved for ${periodNumbers.length} period${periodNumbers.length > 1 ? "s" : ""}` });
      onDone();
    } else {
      toast({ variant: "destructive", title: "Some periods were not saved", description: failed.join(" | ") });
    }
  }

  const heading = `${subjectName} - ${sectionLabel} - ${periodNumbers.length > 1 ? `Periods ${periodNumbers.join(", ")}` : `Period ${periodNumbers[0]}`}, ${date}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{heading}</p>
        <Button variant="outline" size="sm" onClick={onCancel} disabled={isSaving}>
          <ArrowLeft className="h-4 w-4 mr-1.5" /> Back to periods
        </Button>
      </div>

      {isLoading ? (
        <div className="h-48 rounded-lg border bg-muted/30 animate-pulse" />
      ) : error ? (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">{error}</CardContent></Card>
      ) : (
        <>
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-6 border-b px-4 py-3">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Switch checked={mode === "ABSENTEES"} onCheckedChange={(c) => pickMode("ABSENTEES", c)} aria-label="Check absentees" />
                Check Absentees
              </label>
              <label className="flex items-center gap-2 text-sm font-medium">
                <Switch checked={mode === "PRESENTEES"} onCheckedChange={(c) => pickMode("PRESENTEES", c)} aria-label="Check presentees" />
                Check Presentees
              </label>
            </div>
            <p className="border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
              {mode === "ABSENTEES" ? "Switch a period (or all periods) on to mark a student Absent." : mode === "PRESENTEES" ? "Switch a period (or all periods) on to mark a student Present." : "Pick one option above to unlock the switches."}
            </p>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="w-9 px-1.5 py-2.5 text-center sm:w-14 sm:px-4 sm:py-3">S.No</th>
                    <th className="px-2 py-2.5 sm:px-4 sm:py-3">Reg No.</th>
                    <th className="px-2 py-2.5 sm:px-4 sm:py-3">Student Name</th>
                    {periodColumns.map((p) => (
                      <th key={p.periodNumber} className="px-2 py-2.5 text-center border-l sm:px-3 sm:py-3">
                        <div>Period {p.periodNumber}</div>
                        <div className="text-[10px] font-normal normal-case text-muted-foreground">{p.startTime} - {p.endTime}</div>
                      </th>
                    ))}
                    {periodColumns.length > 1 && <th className="px-2 py-2.5 text-center border-l sm:px-3 sm:py-3">All periods</th>}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {roster.map((s, i) => {
                    const open = periodNumbers.filter((n) => draft[s.studentId]?.[n] !== "ON_DUTY" && !lockedCells.has(`${s.studentId}:${n}`));
                    return (
                      <tr
                        key={s.studentId}
                        onClick={() => setActiveRow(s.studentId)}
                        className={`transition-colors hover:bg-primary/10 ${activeRow === s.studentId ? "bg-primary/10" : ""}`}
                      >
                        <td className="w-9 px-1.5 py-2.5 text-center text-xs text-muted-foreground tabular-nums sm:w-14 sm:px-4 sm:text-sm">{i + 1}</td>
                        <td className="px-2 py-2.5 font-mono text-sm font-semibold sm:px-4 sm:text-sm sm:font-medium whitespace-nowrap">{s.rollNumber}</td>
                        <td className="px-2 py-2.5 font-medium sm:px-4">{s.name}</td>
                        {periodNumbers.map((n) => (
                          <td key={n} className="px-2 py-2.5 text-center border-l whitespace-nowrap sm:px-3">
                            {draft[s.studentId]?.[n] === "ON_DUTY" ? (
                              <span title="Approved permission (locked)" className="inline-flex rounded-full border px-2 py-0.5 text-xs font-medium">On Duty</span>
                            ) : (
                              // A gate pass: the switch is left unmarked and disabled, with a "Gate Pass" label beside it.
                              // (The server records the period as Absent and refuses any change to it.)
                              <span className="inline-flex items-center gap-2">
                                <Switch
                                  checked={lockedCells.has(`${s.studentId}:${n}`) ? lockedCells.get(`${s.studentId}:${n}`)?.aria.includes(", present") === true && meaning === "PRESENT" : draft[s.studentId]?.[n] === meaning}
                                  disabled={!mode || isSaving || lockedCells.has(`${s.studentId}:${n}`)}
                                  onCheckedChange={(c) => setCell(s.studentId, n, c ? meaning : opposite)}
                                  aria-label={lockedCells.has(`${s.studentId}:${n}`) ? `${s.name} period ${n}: ${lockedCells.get(`${s.studentId}:${n}`)?.aria}` : `Mark ${s.name} period ${n} ${meaning === "PRESENT" ? "present" : "absent"}`}
                                />
                                {lockedCells.get(`${s.studentId}:${n}`) && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700" title={lockedCells.get(`${s.studentId}:${n}`)!.title}>{lockedCells.get(`${s.studentId}:${n}`)!.text}</span>}
                              </span>
                            )}
                          </td>
                        ))}
                        {periodColumns.length > 1 && (
                          <td className="px-2 py-2.5 text-center border-l whitespace-nowrap sm:px-3">
                            {open.length === 0 ? (
                              <span className="text-xs text-muted-foreground">Permission</span>
                            ) : (
                              <Switch
                                checked={open.every((n) => draft[s.studentId]?.[n] === meaning)}
                                disabled={!mode || isSaving}
                                onCheckedChange={(c) => setRow(s.studentId, c ? meaning : opposite)}
                                title={`Applies to Periods ${open.join(", ")}. Permission periods are kept.`}
                                aria-label={`Mark ${s.name} ${meaning === "PRESENT" ? "present" : "absent"} for all periods`}
                              />
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="space-y-4 p-4">
              <div className="space-y-2">
                <Label htmlFor="office-edit-notes" className="text-sm font-medium">Record of the Class Work *</Label>
                <Textarea id="office-edit-notes" rows={2} value={classNotes} onChange={(e) => setClassNotes(e.target.value)} disabled={isSaving} placeholder="What was taught/done in this class?" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="office-edit-reason" className="text-sm font-medium">Reason for this change *</Label>
                <Textarea id="office-edit-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} disabled={isSaving} placeholder="Reason recorded with the change, for example: correction requested by the faculty member." />
              </div>
            </div>
            <CardContent className="flex items-center justify-end border-t py-4">
              <Button onClick={() => void save()} disabled={!canSave} loading={isSaving}>
                <Lock className="h-4 w-4" /> Save Attendance ({periodNumbers.length} Period{periodNumbers.length > 1 ? "s" : ""})
              </Button>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
