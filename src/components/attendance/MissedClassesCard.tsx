"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlarmClock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { groupMissedPeriods, type MissedClassGroup, type MissedPeriodLike } from "@/lib/studentAttendance/lateMark";
import { dmy } from "@/lib/utils";
import type { StudentAttendanceMark, StudentAttendanceSession } from "@/types";

interface Missed extends MissedPeriodLike {
  sectionName: string;
}

const keyOf = (g: MissedClassGroup<Missed>) => `${g.assignmentId}_${g.date}_${g.periodNumbers.join("-")}_${g.labBatch ?? ""}`;
const periodLabelOf = (g: Pick<MissedClassGroup<Missed>, "periodNumbers">) =>
  g.periodNumbers.length > 1 ? `Periods ${g.periodNumbers.join(", ")}` : `Period ${g.periodNumbers[0]}`;

// Mark Attendance > Missed Classes (Late Marking, lib/studentAttendance/lateMark.ts): the faculty member's own
// periods of the last few days whose posting closed without a submit. Consecutive lab periods are grouped so a
// 3-period lab is marked and submitted at once. "Mark Late" asks the reason, opens the class list (POST
// student-attendance with lateMark), and submits it (PATCH). The HOD of the class's department is told.
export function MissedClassesCard() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<MissedClassGroup<Missed> | null>(null);
  const q = useQuery({
    queryKey: ["late-mark-missed"],
    // Missed classes change only when a period closes, and marking one refetches below, so 5 minutes is enough.
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const r = await fetch("/api/college/student-attendance/late-mark", { cache: "no-store" });
      const d = (await r.json().catch(() => ({}))) as { days?: number; periods?: Missed[]; error?: string };
      if (!r.ok) throw new Error(d.error ?? "Unable to load missed classes.");
      return { days: d.days ?? 0, periods: d.periods ?? [] };
    },
  });
  const groups = useMemo(() => groupMissedPeriods(q.data?.periods ?? []), [q.data?.periods]);
  if (!q.data || q.data.days <= 0 || groups.length === 0) return null;

  return (
    <Card className="border-amber-200 dark:border-amber-900">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><AlarmClock className="h-4 w-4" />Missed Classes</CardTitle>
        <CardDescription>
          View classes from the last {q.data.days} day{q.data.days === 1 ? "" : "s"} for which attendance was not recorded. Submit attendance late with a reason, and your HOD will be notified.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <ul className="divide-y text-sm">
          {groups.map((g, idx) => (
            <li key={`${keyOf(g)}_${idx}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <div className="min-w-0">
                <p className="font-medium">
                  {dmy(g.date)} · {periodLabelOf(g)} · {g.startTime}–{g.endTime}
                  {g.draft && <span className="ml-2 rounded border px-1 text-[10px] font-normal text-muted-foreground">Draft saved</span>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {g.subjectName} · {[g.department, g.sectionName].filter(Boolean).join(" ")}
                  {g.labBatch ? ` · Batch ${g.labBatch}` : ""}
                </p>
                {g.blocked && <p className="text-xs text-muted-foreground italic">{g.blocked}</p>}
              </div>
              {!g.blocked && <Button size="sm" variant="outline" onClick={() => setOpen(g)}>Mark Late</Button>}
            </li>
          ))}
        </ul>
      </CardContent>
      {open && (
        <LateMarkDialog
          group={open}
          onClose={() => setOpen(null)}
          onDone={() => {
            const done = open;
            setOpen(null);
            if (done) {
              queryClient.setQueryData<{ days?: number; periods?: Missed[] }>(["late-mark-missed"], (old) =>
                old?.periods ? { ...old, periods: old.periods.filter((p) => !(p.assignmentId === done.assignmentId && p.date === done.date && done.periodNumbers.includes(p.periodNumber))) } : old
              );
            }
            void q.refetch();
            // The home page keeps its own copy of the list for 5 minutes: drop it so the marked class is gone there too.
            void queryClient.invalidateQueries({ queryKey: ["faculty-home", "late-mark"] });
          }}
        />
      )}
    </Card>
  );
}

type OpenedSession = StudentAttendanceSession & { id: string; periodNumber: number };

function LateMarkDialog({ group, onClose, onDone }: { group: MissedClassGroup<Missed>; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<OpenedSession[] | null>(null);
  const [submittedIds, setSubmittedIds] = useState<Set<string>>(() => new Set());
  const [marks, setMarks] = useState<Record<string, StudentAttendanceMark | null>>({});
  const [notes, setNotes] = useState("");

  async function openList() {
    setBusy(true); setError(null);
    try {
      const results = await Promise.all(
        group.periods.map(async (p) => {
          const res = await fetch("/api/college/student-attendance", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ assignmentId: p.assignmentId, date: p.date, periodNumber: p.periodNumber, lateMark: { reason: reason.trim() } }),
          });
          const d = (await res.json().catch(() => ({}))) as { session?: StudentAttendanceSession & { id: string }; error?: string; code?: string };
          return { periodNumber: p.periodNumber, ok: res.ok, status: res.status, code: d.code, session: d.session, error: d.error };
        }),
      );
      if (results.some((r) => r.status === 409 && r.code === "ALREADY_MARKED")) {
        toast({ title: "This class was already submitted." });
        onDone();
        return;
      }
      const failed = results.find((r) => !r.ok || !r.session);
      if (failed) {
        const prefix = group.periods.length > 1 ? `Period ${failed.periodNumber}: ` : "";
        setError(`${prefix}${failed.error ?? "Unable to open the class list. Try again."}`);
        return;
      }
      const openSessions: OpenedSession[] = results
        .filter((r) => r.session!.status !== "SUBMITTED")
        .map((r) => ({ ...r.session!, periodNumber: r.session!.periodNumber ?? r.periodNumber }))
        .sort((a, b) => a.periodNumber - b.periodNumber);
      if (openSessions.length === 0) {
        toast({ title: "This class was already submitted." });
        onDone();
        return;
      }

      const initialMarks: Record<string, StudentAttendanceMark | null> = {};
      for (const e of openSessions[0].entries) {
        const entriesForStudent = openSessions.map((s) => s.entries.find((x) => x.studentId === e.studentId));
        const allOnDuty = entriesForStudent.every((x) => x?.status === "ON_DUTY");
        const allCovered = entriesForStudent.every((x) => x?.status === "ON_DUTY" || !!x?.locked);
        if (allOnDuty) {
          initialMarks[e.studentId] = "ON_DUTY";
        } else if (allCovered) {
          initialMarks[e.studentId] = "ABSENT";
        } else {
          const saved = entriesForStudent.find((x) => x && x.status !== "ON_DUTY" && !x.locked && (x.status === "PRESENT" || x.status === "ABSENT"));
          initialMarks[e.studentId] = saved?.status ?? null;
        }
      }
      setSessions(openSessions);
      setSubmittedIds(new Set());
      setMarks(initialMarks);
      setNotes(openSessions.find((s) => s.classNotes?.trim())?.classNotes ?? "");
    } catch {
      setError("Unable to open the class list. Check the connection and try again.");
    } finally { setBusy(false); }
  }

  const coverageFor = useMemo(() => {
    const out = new Map<string, { allOnDuty: boolean; allCovered: boolean; odPeriods: number[]; lockedPeriods: number[]; unit?: "UNIT" | "EVENT" }>();
    if (!sessions) return out;
    for (const e of sessions[0].entries) {
      const odPeriods: number[] = [];
      const lockedPeriods: number[] = [];
      let unit: "UNIT" | "EVENT" | undefined;
      for (const s of sessions) {
        const match = s.entries.find((x) => x.studentId === e.studentId);
        if (match?.status === "ON_DUTY") odPeriods.push(s.periodNumber);
        else if (match?.locked) { lockedPeriods.push(s.periodNumber); if (match.locked === "UNIT" || match.locked === "EVENT") unit = match.locked; }
      }
      out.set(e.studentId, {
        ...(unit ? { unit } : {}),
        allOnDuty: odPeriods.length === sessions.length,
        allCovered: odPeriods.length + lockedPeriods.length === sessions.length,
        odPeriods,
        lockedPeriods,
      });
    }
    return out;
  }, [sessions]);

  function setAll(status: "PRESENT" | "ABSENT") {
    setMarks((m) => Object.fromEntries(Object.entries(m).map(([id, v]) => [id, coverageFor.get(id)?.allCovered ? v : status])));
  }

  const roster = sessions ? sessions[0].entries : [];
  const unmarked = sessions ? roster.filter((e) => !coverageFor.get(e.studentId)?.allCovered && !marks[e.studentId]).length : 0;
  const needNotes = !!sessions && sessions.some((s) => !s.attendanceOnly) && !notes.trim();

  async function submit() {
    if (!sessions) return;
    setBusy(true); setError(null);
    const done = new Set(submittedIds);
    try {
      for (const s of sessions) {
        if (done.has(s.id)) continue;
        const entries = s.entries
          .filter((e) => e.status !== "ON_DUTY" && !e.locked)
          .map((e) => ({ studentId: e.studentId, status: marks[e.studentId] ?? null }));
        const res = await fetch(`/api/college/student-attendance/${s.id}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          // A Honors / Minor period has no saved draft, so its reason travels with the submit.
          body: JSON.stringify({ entries, classNotes: notes, submit: true, ...(s.lateMark ? { lateMark: { reason: s.lateMark.reason } } : {}) }),
        });
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setSubmittedIds(done);
          const prefix = sessions.length > 1 ? `Period ${s.periodNumber}: ` : "";
          setError(`${prefix}${d.error ?? "Unable to submit the attendance. Try again."}`);
          return;
        }
        done.add(s.id);
      }
      const presentCount = roster.filter((e) => marks[e.studentId] === "PRESENT").length;
      const absentCount = roster.filter((e) => marks[e.studentId] === "ABSENT").length;
      const periodSummary = sessions.length > 1 ? `Submitted ${sessions.length} periods (${sessions.map((s) => `P${s.periodNumber}`).join(", ")}). ` : "";
      toast({
        variant: "success",
        title: "Attendance submitted.",
        description: `${periodSummary}Presentees: ${presentCount}, Absentees: ${absentCount}. Marked late - your HOD has been told.`,
      });
      onDone();
    } catch {
      setSubmittedIds(done);
      setError("Unable to submit the attendance. Check the connection and try again.");
    } finally { setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Mark Class Late</DialogTitle>
          <DialogDescription>
            {dmy(group.date)} · {periodLabelOf(group)} ({group.startTime}–{group.endTime}) · {group.subjectName} · {[group.department, group.sectionName].filter(Boolean).join(" ")}
            {group.labBatch ? ` · Batch ${group.labBatch}` : ""}
          </DialogDescription>
        </DialogHeader>

        {!sessions ? (
          <div className="space-y-1.5">
            <Label htmlFor="late-reason">Reason for Marking Late</Label>
            <Textarea id="late-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why the attendance was not posted on time" />
            <p className="text-xs text-muted-foreground">The HOD of this class&apos;s department sees the reason.</p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                {roster.length} students{unmarked ? ` · ${unmarked} not marked` : ""}
                {sessions.length > 1 ? ` · Marks apply to ${periodLabelOf(group)} together` : ""}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setAll("PRESENT")}>All Present</Button>
                <Button size="sm" variant="outline" onClick={() => setAll("ABSENT")}>All Absent</Button>
              </div>
            </div>
            <ul className="max-h-72 divide-y overflow-y-auto rounded-md border text-sm">
              {roster.map((e, i) => {
                const m = marks[e.studentId];
                const cov = coverageFor.get(e.studentId);
                return (
                  <li key={e.studentId} className="flex items-center justify-between gap-2 px-3 py-1.5">
                    <span className="min-w-0 truncate">
                      <span className="mr-2 text-muted-foreground">{i + 1}.</span>
                      <span className="font-mono">{e.rollNumber || e.name}</span>
                      {cov && !cov.allCovered && (cov.odPeriods.length > 0 || cov.lockedPeriods.length > 0) && (
                        <span className="ml-2 text-[11px] text-muted-foreground">
                          {[
                            cov.odPeriods.length ? `OD: P${cov.odPeriods.join(", P")}` : "",
                            cov.lockedPeriods.length ? `${cov.unit ? (cov.unit === "EVENT" ? "Event Permission" : "Unit Permission") : "Exit"}: P${cov.lockedPeriods.join(", P")}` : "",
                          ].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </span>
                    {cov?.allOnDuty ? (
                      <span className="text-xs text-muted-foreground">On Duty</span>
                    ) : cov?.allCovered ? (
                      <span className="text-xs text-muted-foreground">{cov.unit ? (cov.unit === "EVENT" ? "Event Permission" : "Unit Permission") : "Approved Exit"}</span>
                    ) : (
                      <div className="flex shrink-0 gap-1">
                        <Button size="sm" variant={m === "PRESENT" ? "default" : "outline"} className="h-7 px-2" onClick={() => setMarks((x) => ({ ...x, [e.studentId]: "PRESENT" }))}>P</Button>
                        <Button size="sm" variant={m === "ABSENT" ? "destructive" : "outline"} className="h-7 px-2" onClick={() => setMarks((x) => ({ ...x, [e.studentId]: "ABSENT" }))}>A</Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="space-y-1.5">
              <Label htmlFor="late-notes">Record of the Class Work{sessions.every((s) => s.attendanceOnly) ? " (Optional)" : ""}</Label>
              <Textarea id="late-notes" rows={2} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {!sessions ? (
            <Button onClick={() => void openList()} loading={busy} disabled={!reason.trim()}>Open Class List</Button>
          ) : (
            <Button onClick={() => void submit()} loading={busy} disabled={unmarked > 0 || needNotes}>
              {sessions.length > 1 ? `Submit Attendance (${sessions.length} Periods)` : "Submit Attendance"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
