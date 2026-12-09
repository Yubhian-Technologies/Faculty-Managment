"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/useToast";
import { istDateKey } from "@/lib/attendance/istTime";
import { dayCodeOf } from "@/lib/openElectives/groupAttendance";
import type { ElectiveSlotDoc } from "@/lib/openElectives/slotDisplay";

interface Row { id: string; rollNumber: string; name: string; sectionId: string; status: string | null }
const DAY_NAMES: Record<string, string> = { MON: "Monday", TUE: "Tuesday", WED: "Wednesday", THU: "Thursday", FRI: "Friday", SAT: "Saturday" };

// Faculty: mark one elective batch once (students of several sections in one list). Saved per section for the reports.
export function ElectiveAttendanceMarker() {
  const [slots, setSlots] = useState<ElectiveSlotDoc[]>([]);
  const [pick, setPick] = useState("");
  const [date, setDate] = useState(istDateKey(new Date()));
  const [rows, setRows] = useState<Row[]>([]);
  const [marks, setMarks] = useState<Record<string, "PRESENT" | "ABSENT">>({});
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  // The caller's own batches: this endpoint already narrows each period to the faculty's own batches.
  useEffect(() => {
    void fetch("/api/college/teaching-assignments").then((r) => r.json())
      .then((j) => setSlots((j.electiveSlots ?? []) as ElectiveSlotDoc[]))
      .catch(() => toast({ variant: "destructive", title: "Unable to load elective periods" }));
  }, []);

  const options = useMemo(() => slots.flatMap((s) => s.batches.map((b) => ({
    key: `${s.id}|${b.batch}`, slotId: s.id, batch: b.batch, day: s.day,
    label: `${b.subjectCode || b.subjectName} · Batch ${b.batch} · ${DAY_NAMES[s.day] ?? s.day} P${s.periodNumber}`,
  }))), [slots]);
  const chosen = options.find((o) => o.key === pick);
  const dayMismatch = !!chosen && !!date && dayCodeOf(date) !== chosen.day;

  useEffect(() => {
    if (!chosen || dayMismatch || !date) return;
    let live = true;
    void fetch(`/api/college/open-elective-attendance?${new URLSearchParams({ slotId: chosen.slotId, batch: chosen.batch, date })}`)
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
  }, [chosen, date, dayMismatch, version]);

  async function submit() {
    if (!chosen) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/open-elective-attendance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slotId: chosen.slotId, batch: chosen.batch, date, marks }),
      });
      const j = (await res.json().catch(() => ({}))) as { saved?: number; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save attendance" }); return; }
      toast({ variant: "success", title: `Attendance saved for ${j.saved ?? 0} students.` });
      setVersion((v) => v + 1);
    } finally { setBusy(false); }
  }

  const markedCount = rows.filter((r) => marks[r.id]).length;

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <label className="text-xs">Elective Batch
            <select className="mt-1 block h-9 rounded-md border bg-background px-2 text-sm" value={pick} onChange={(e) => { setPick(e.target.value); setRows([]); }}>
              <option value="">Select batch</option>
              {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          </label>
          <label className="text-xs">Date
            <Input type="date" className="mt-1 h-9 w-44" value={date} onChange={(e) => { setDate(e.target.value); setRows([]); }} />
          </label>
        </CardContent>
      </Card>
      {options.length === 0 && <p className="text-sm text-muted-foreground">No elective batch is assigned to you.</p>}
      {dayMismatch && <p className="text-sm text-destructive">That date is not a {DAY_NAMES[chosen!.day] ?? chosen!.day}. Pick a date this period is held on.</p>}
      {rows.length > 0 && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setMarks(Object.fromEntries(rows.map((r) => [r.id, "PRESENT" as const])))}>All Present</Button>
              <span className="text-xs text-muted-foreground">{markedCount} of {rows.length} marked</span>
              <Button disabled={busy || markedCount !== rows.length} onClick={() => void submit()}>Submit Attendance</Button>
            </div>
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="p-2">Regd. No</th><th className="p-2">Name</th><th className="p-2">Mark</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b">
                    <td className="p-2">{r.rollNumber || "-"}</td><td className="p-2">{r.name}</td>
                    <td className="space-x-2 p-2">
                      {(["PRESENT", "ABSENT"] as const).map((m) => (
                        <Button key={m} size="sm" variant={marks[r.id] === m ? "default" : "outline"} onClick={() => setMarks((x) => ({ ...x, [r.id]: m }))}>
                          {m === "PRESENT" ? "Present" : "Absent"}
                        </Button>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
