"use client";

import { useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { useAuthStore } from "@/store/authStore";
import { readDraft, withDraft, writeDraft } from "@/lib/openElectives/markDraft";
import { checkedMeaningFor, defaultFillFor, markSwitchClass, type AttendanceMode } from "@/lib/studentAttendance/markMode";
import type { ElectivePeriod } from "@/lib/openElectives/groupPeriods";

interface Row { id: string; rollNumber: string; name: string; sectionId: string; status: string | null; onDuty?: boolean; lock?: "ON_DUTY" | "PERMISSION" | "GATE_PASS" | "UNIT"; label?: string }

const PHASE_LABEL = { UPCOMING: "Not started", OPEN: "Open", ENDED: "Ended" } as const;

// Mark Attendance > Elective Classes: today's elective batches (students of several sections), each with its own period
// window. Reuses the same Check Absentees / Check Presentees Switch UI as normal attendance marking, while saving per
// section via /api/college/open-elective-attendance so every report and student view counts it like any class.
// `late`: missed Honors / Minor periods of earlier days - each card carries its date, a reason is required, and no
// unsaved draft is kept (the draft belongs to today's live cards).
export function ElectiveAttendanceMarker({ periods, onSaved, late = false }: { periods: (ElectivePeriod & { date?: string })[]; onSaved?: () => void; late?: boolean }) {
  const uid = useAuthStore((s) => s.user?.uid ?? "");
  // The college's calendar day (IST); the server re-checks it against its own clock.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const [reason, setReason] = useState("");
  // Unsaved ticks from before a reload (lib/openElectives/markDraft.ts): the same batch opens again.
  const [restored] = useState(() => (late || typeof window === "undefined" ? null : readDraft(uid, today)));
  const [openKey, setOpenKey] = useState(restored?.openKey ?? "");
  const [rows, setRows] = useState<Row[]>([]);
  const [marks, setMarks] = useState<Record<string, "PRESENT" | "ABSENT">>({});
  const [mode, setMode] = useState<AttendanceMode | null>(restored ? restored.mode : "ABSENTEES");
  const [submitted, setSubmitted] = useState(false);
  const [notes, setNotes] = useState("");
  // A leave substitute only takes attendance: the class work record is optional for them.
  const [covering, setCovering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const keyOf = (p: ElectivePeriod & { date?: string }) => `${p.groupId}|${p.batch}|${p.periodNumber}${p.date ? `|${p.date}` : ""}`;
  const active = periods.find((p) => keyOf(p) === openKey);
  const date = active?.date ?? today;
  // The Mark Attendance page re-reads today's periods whenever the tab becomes visible again (and on a timer), which hands
  // this component brand-new period objects. The batch list must NOT be reloaded for that - it would replace the ticks the
  // faculty has made but not yet saved with the defaults. So the load below depends on WHICH batch is open (openKey) and on
  // a save (version), never on the identity of the period object; it reads the current one through this ref.
  const activeRef = useRef(active);
  // Declared before the load effect, so it has already run when that one reads the ref.
  useEffect(() => { activeRef.current = active; });

  // Also runs once the day's periods arrive, for a batch reopened after a reload.
  const ready = !!active;
  useEffect(() => {
    const active = activeRef.current;
    if (!active) return;
    let live = true;
    void fetch(`/api/college/open-elective-attendance?${new URLSearchParams({ groupId: active.groupId, batch: active.batch, periodNumber: String(active.periodNumber), date, ...(late ? { late: "1" } : {}) })}`)
      .then(async (r) => ({ ok: r.ok, j: await r.json() as { students?: Row[]; submitted?: boolean; classNotes?: string; covering?: boolean; error?: string } }))
      .then(({ ok, j }) => {
        if (!live) return;
        if (!ok) { setRows([]); toast({ variant: "destructive", title: j.error ?? "Unable to load the batch" }); return; }
        const list = j.students ?? [];
        const hasSaved = !!j.submitted || list.some((s) => s.status === "PRESENT" || s.status === "ABSENT");
        setSubmitted(hasSaved);
        setRows(list);
        const fill = defaultFillFor("ABSENTEES") as "PRESENT" | "ABSENT";
        const nextMarks: Record<string, "PRESENT" | "ABSENT"> = {};
        for (const s of list) {
          if (s.onDuty) continue;
          if (s.status === "PRESENT" || s.status === "ABSENT") nextMarks[s.id] = s.status;
          else if (!hasSaved) nextMarks[s.id] = fill;
        }
        const draft = late ? null : readDraft(uid, date);
        setMarks(withDraft(nextMarks, list, draft, openKey));
        setNotes((draft?.openKey === openKey ? draft.notes : undefined) ?? j.classNotes ?? "");
        setCovering(!!j.covering);
      })
      .catch(() => { if (live) toast({ variant: "destructive", title: "Unable to load the batch" }); });
    return () => { live = false; };
  }, [openKey, version, date, ready, uid, late]);

  if (periods.length === 0) return null;

  const keep = (nextMode: AttendanceMode | null, nextMarks: Record<string, "PRESENT" | "ABSENT">, nextNotes: string = notes) => {
    if (!late) writeDraft(uid, { date, openKey, mode: nextMode, marks: nextMarks, notes: nextNotes });
  };

  function pickMode(next: AttendanceMode, checked: boolean) {
    if (!checked) { setMode((prev) => (prev === next ? null : prev)); return; }
    setMode(next);
    if (!submitted) {
      const fill = defaultFillFor(next) as "PRESENT" | "ABSENT";
      const filled = Object.fromEntries(rows.filter((r) => !r.onDuty).map((r) => [r.id, fill]));
      setMarks(filled);
      keep(next, filled);
    } else keep(next, marks);
  }

  async function submit() {
    if (!active) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/open-elective-attendance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId: active.groupId, batch: active.batch, periodNumber: active.periodNumber, date, marks, classNotes: notes, ...(late ? { lateMark: { reason } } : {}) }),
      });
      const j = (await res.json().catch(() => ({}))) as { saved?: number; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save attendance" }); return; }
      toast({ variant: "success", title: `Attendance saved for ${j.saved ?? 0} students.` });
      if (!late) writeDraft(uid, null); // saved: the server's copy is the one to show
      setVersion((v) => v + 1);
      onSaved?.();
    } finally { setBusy(false); }
  }

  const needed = rows.filter((r) => !r.onDuty);
  const markedCount = needed.filter((r) => marks[r.id]).length;
  const meaning = checkedMeaningFor(mode) as "PRESENT" | "ABSENT";
  const opposite: "PRESENT" | "ABSENT" = meaning === "PRESENT" ? "ABSENT" : "PRESENT";
  const canSubmit = !!active?.isOpen && !busy && !!mode && markedCount === needed.length && (covering || !!notes.trim()) && (!late || !!reason.trim());

  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold">{late ? "Missed Honors and Minor Classes" : "Elective, Honors and Minor Classes Today"}</p>
      {periods.map((p) => (
        <Card key={keyOf(p)} className="overflow-hidden">
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">{p.subjectCode || p.subjectName}{p.groupId.startsWith("prog_") ? "" : ` · Batch ${p.batch}`}</p>
                <p className="text-xs text-muted-foreground">
                  {p.date ? `${dmy(p.date)} · ` : ""}Period {p.periodNumber}{p.startTime ? ` · ${p.startTime}–${p.endTime}` : ""}{p.blocked ? ` · ${p.blocked}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium">{late ? "Missed" : p.submitted ? "Submitted" : PHASE_LABEL[p.phase]}</span>
                <Button size="sm" variant={openKey === keyOf(p) ? "default" : "outline"} disabled={late && !!p.blocked} onClick={() => { if (!late) writeDraft(uid, null); setOpenKey(openKey === keyOf(p) ? "" : keyOf(p)); setRows([]); setMode("ABSENTEES"); setNotes(""); setReason(""); }}>
                  {openKey === keyOf(p) ? "Close" : p.submitted ? "View" : "Mark"}
                </Button>
              </div>
            </div>

            {openKey === keyOf(p) && rows.length > 0 && (
              <div className="rounded-lg border overflow-hidden">
                <div className="flex flex-wrap items-center gap-6 border-b px-4 py-3">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <Switch checked={mode === "ABSENTEES"} disabled={!p.isOpen} onCheckedChange={(c) => pickMode("ABSENTEES", c)} aria-label="Check absentees" />
                    Check Absentees
                  </label>
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <Switch checked={mode === "PRESENTEES"} disabled={!p.isOpen} onCheckedChange={(c) => pickMode("PRESENTEES", c)} aria-label="Check presentees" />
                    Check Presentees
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
                  <span>
                    {mode === "ABSENTEES" ? "Switch a student on to mark them Absent." : mode === "PRESENTEES" ? "Switch a student on to mark them Present." : "Pick one option above to unlock the switches."}
                  </span>
                  <span className="inline-flex items-center gap-3 font-medium">
                    <span className="inline-flex items-center gap-1.5 text-blue-700 dark:text-blue-400">
                      <span className="h-2.5 w-2.5 rounded-full bg-blue-600" /> Blue = Present
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-red-700 dark:text-red-400">
                      <span className="h-2.5 w-2.5 rounded-full bg-red-600" /> Red = Absent
                    </span>
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="w-10 px-2 py-2.5 text-center">S.No</th>
                        <th className="w-[1%] whitespace-nowrap pl-1.5 pr-4 py-2.5">Regd. No</th>
                        <th className="px-3 py-2.5">Student Name</th>
                        <th className="w-[1%] px-3 py-2.5 text-center border-l whitespace-nowrap">Period {p.periodNumber}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {rows.map((r, i) => {
                        const rowStatus = marks[r.id];
                        return (
                          <tr key={r.id}>
                            <td className="w-10 px-2 py-2.5 text-center text-xs text-muted-foreground tabular-nums">{i + 1}</td>
                            <td className="w-[1%] pl-1.5 pr-4 py-2.5 font-mono text-[19px] sm:text-xl font-semibold tracking-tight whitespace-nowrap">{r.rollNumber || "-"}</td>
                            <td className="px-3 py-2.5 font-medium">{r.name}</td>
                            <td className="w-[1%] px-3 py-2.5 text-center border-l whitespace-nowrap">
                              {r.onDuty ? (
                                <span className="inline-flex rounded-full border px-2 py-0.5 text-xs font-medium text-muted-foreground">
                                  {r.lock === "PERMISSION" ? "Permission - Present" : r.lock === "GATE_PASS" ? "Approved Exit - Absent" : r.lock === "UNIT" ? `Unit Permission${r.label ? ` (${r.label})` : ""} - ${r.status === "PRESENT" ? "Present" : "Absent"}` : "On Duty"}
                                </span>
                              ) : (
                                <Switch
                                  checked={rowStatus === meaning}
                                  disabled={!p.isOpen || !mode || busy}
                                  onCheckedChange={(c) => { const next = { ...marks, [r.id]: c ? meaning : opposite }; setMarks(next); keep(mode, next); }}
                                  className={mode ? markSwitchClass(rowStatus) : undefined}
                                  aria-label={`Mark ${r.name} ${meaning === "PRESENT" ? "present" : "absent"}`}
                                />
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="space-y-1.5 border-t px-4 py-3">
                  <Label htmlFor="electiveClassNotes" className="text-sm font-medium">Record of the Class Work{covering ? "" : " *"}</Label>
                  <Textarea id="electiveClassNotes" rows={2} maxLength={5000} value={notes} disabled={!p.isOpen || busy}
                    onChange={(e) => { setNotes(e.target.value); keep(mode, marks, e.target.value); }}
                    placeholder="Topics covered in this class" />
                </div>
                {late && (
                  <div className="space-y-1.5 border-t px-4 py-3">
                    <Label htmlFor="lateReason" className="text-sm font-medium">Reason for Marking Late *</Label>
                    <Textarea id="lateReason" rows={2} maxLength={500} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
                  <span className="text-xs text-muted-foreground">
                    {markedCount} of {needed.length} marked{!p.isOpen ? " · Marking is open only during the period." : ""}
                  </span>
                  <Button disabled={!canSubmit} onClick={() => void submit()}>Submit Attendance</Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
