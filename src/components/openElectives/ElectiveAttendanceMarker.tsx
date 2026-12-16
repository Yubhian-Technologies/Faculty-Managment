"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import type { ElectivePeriod } from "@/lib/openElectives/groupPeriods";

interface Row { id: string; rollNumber: string; name: string; sectionId: string; status: string | null; onDuty?: boolean; lock?: "ON_DUTY" | "PERMISSION" | "GATE_PASS" }

const PHASE_LABEL = { UPCOMING: "Not started", OPEN: "Open", ENDED: "Ended" } as const;

// Mark Attendance > Elective Classes: today's elective batches (students of several sections), each with its own period
// window. Marking one batch is ONE list; it is saved per section so every report and student view counts it like any class.
export function ElectiveAttendanceMarker({ periods, onSaved }: { periods: ElectivePeriod[]; onSaved?: () => void }) {
  const [openKey, setOpenKey] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [marks, setMarks] = useState<Record<string, "PRESENT" | "ABSENT">>({});
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  // The college's calendar day (IST); the server re-checks it against its own clock.
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

  const keyOf = (p: ElectivePeriod) => `${p.groupId}|${p.batch}|${p.periodNumber}`;
  const active = periods.find((p) => keyOf(p) === openKey);

  useEffect(() => {
    if (!active) return;
    let live = true;
    void fetch(`/api/college/open-elective-attendance?${new URLSearchParams({ groupId: active.groupId, batch: active.batch, periodNumber: String(active.periodNumber), date })}`)
      .then(async (r) => ({ ok: r.ok, j: await r.json() as { students?: Row[]; error?: string } }))
      .then(({ ok, j }) => {
        if (!live) return;
        if (!ok) { setRows([]); toast({ variant: "destructive", title: j.error ?? "Unable to load the batch" }); return; }
        const list = j.students ?? [];
        setRows(list);
        setMarks(Object.fromEntries(list.filter((s) => s.status === "PRESENT" || s.status === "ABSENT").map((s) => [s.id, s.status as "PRESENT" | "ABSENT"])));
      })
      .catch(() => { if (live) toast({ variant: "destructive", title: "Unable to load the batch" }); });
    return () => { live = false; };
  }, [active, version, date]);

  if (periods.length === 0) return null;

  async function submit() {
    if (!active) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/open-elective-attendance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId: active.groupId, batch: active.batch, periodNumber: active.periodNumber, date, marks }),
      });
      const j = (await res.json().catch(() => ({}))) as { saved?: number; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save attendance" }); return; }
      toast({ variant: "success", title: `Attendance saved for ${j.saved ?? 0} students.` });
      setVersion((v) => v + 1);
      onSaved?.();
    } finally { setBusy(false); }
  }

  const needed = rows.filter((r) => !r.onDuty);
  const markedCount = needed.filter((r) => marks[r.id]).length;
  const canSubmit = !!active?.isOpen && !busy && markedCount === needed.length;

  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold">Elective Classes Today</p>
      {periods.map((p) => (
        <Card key={keyOf(p)}>
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">{p.subjectCode || p.subjectName} · Batch {p.batch}</p>
                <p className="text-xs text-muted-foreground">
                  Period {p.periodNumber}{p.startTime ? ` · ${p.startTime}–${p.endTime}` : ""}{p.blocked ? ` · ${p.blocked}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium">{p.submitted ? "Submitted" : PHASE_LABEL[p.phase]}</span>
                <Button size="sm" variant={openKey === keyOf(p) ? "default" : "outline"} onClick={() => { setOpenKey(openKey === keyOf(p) ? "" : keyOf(p)); setRows([]); }}>
                  {openKey === keyOf(p) ? "Close" : p.submitted ? "View" : "Mark"}
                </Button>
              </div>
            </div>

            {openKey === keyOf(p) && rows.length > 0 && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" disabled={!p.isOpen}
                    onClick={() => setMarks(Object.fromEntries(needed.map((r) => [r.id, "PRESENT" as const])))}>All Present</Button>
                  <span className="text-xs text-muted-foreground">{markedCount} of {needed.length} marked</span>
                  <Button disabled={!canSubmit} onClick={() => void submit()}>Submit Attendance</Button>
                  {!p.isOpen && <span className="text-xs text-muted-foreground">Marking is open only during the period.</span>}
                </div>
                <table className="w-full text-sm">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="p-2">Regd. No</th><th className="p-2">Name</th><th className="p-2">Mark</th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} className="border-b">
                        <td className="p-2">{r.rollNumber || "-"}</td><td className="p-2">{r.name}</td>
                        <td className="space-x-2 p-2">
                          {r.onDuty ? <span className="text-xs text-muted-foreground">{r.lock === "PERMISSION" ? "Permission - Present" : r.lock === "GATE_PASS" ? "Approved Exit - Absent" : "Permission"}</span> : (["PRESENT", "ABSENT"] as const).map((m) => (
                            <Button key={m} size="sm" disabled={!p.isOpen} variant={marks[r.id] === m ? "default" : "outline"} onClick={() => setMarks((x) => ({ ...x, [r.id]: m }))}>
                              {m === "PRESENT" ? "Present" : "Absent"}
                            </Button>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
