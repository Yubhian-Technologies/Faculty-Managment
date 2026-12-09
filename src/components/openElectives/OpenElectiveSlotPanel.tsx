"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FacultySearchSelect, type FacultySearchOption } from "@/components/timetable/FacultySearchSelect";
import { toast } from "@/hooks/useToast";

interface Slot { id: string; day: string; periodNumber: number; batches: { batch: string; facultyName: string; studentCount: number; subjectCode?: string }[] }

const SELECT_CLASS = "h-9 rounded-md border bg-background px-2 text-sm";
const DAYS: [string, string][] = [["MON", "Monday"], ["TUE", "Tuesday"], ["WED", "Wednesday"], ["THU", "Thursday"], ["FRI", "Friday"], ["SAT", "Saturday"]];
const PERIODS = Array.from({ length: 8 }, (_, i) => i + 1);
const dayName = (code: string) => DAYS.find(([c]) => c === code)?.[1] ?? code;

// HOD / Timetable Incharge: place the group's ONE elective period (every batch together) and give each batch its
// faculty. The period is stored once; every section the students sit in shows it.
export function OpenElectiveSlotPanel({
  groupId, semester, batchLabels,
}: { groupId: string; semester: string; batchLabels: string[] }) {
  const [slots, setSlots] = useState<Slot[]>([]);
  const [faculty, setFaculty] = useState<FacultySearchOption[]>([]);
  const [day, setDay] = useState("");
  const [period, setPeriod] = useState("");
  const [facultyByBatch, setFacultyByBatch] = useState<Record<string, string>>({});
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetch("/api/college/faculty?availableOnly=true&includeParent=true").then((r) => r.json())
      .then((j) => setFaculty((j.faculty ?? []) as FacultySearchOption[]))
      .catch(() => toast({ variant: "destructive", title: "Unable to load faculty" }));
  }, []);

  useEffect(() => {
    let live = true;
    void fetch(`/api/college/open-elective-slots?${new URLSearchParams({ groupId, semester })}`).then((r) => r.json())
      .then((j) => { if (live) setSlots((j.slots ?? []) as Slot[]); })
      .catch(() => { if (live) toast({ variant: "destructive", title: "Unable to load elective periods" }); });
    return () => { live = false; };
  }, [groupId, semester, version]);

  const complete = !!day && !!period && batchLabels.length > 0 && batchLabels.every((b) => facultyByBatch[b]);

  async function place() {
    setBusy(true);
    try {
      const res = await fetch("/api/college/open-elective-slots", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          groupId, semester: Number(semester), day, periodNumber: Number(period),
          batches: batchLabels.map((b) => ({ batch: b, facultyId: facultyByBatch[b] })),
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { warnings?: string[]; error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to place the elective period" }); return; }
      toast({ variant: "success", title: "Elective period placed.", description: (j.warnings ?? []).join(" ") || undefined });
      setVersion((v) => v + 1);
    } finally { setBusy(false); }
  }

  async function remove(id: string) {
    const res = await fetch(`/api/college/open-elective-slots?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to remove the elective period" }); return; }
    toast({ variant: "success", title: "Elective period removed." });
    setVersion((v) => v + 1);
  }

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <p className="text-sm font-semibold">Elective Period</p>
        {batchLabels.length === 0 ? (
          <p className="text-xs text-muted-foreground">Give the enrolled students a batch first, then place the period.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs">Day
                <select className={`${SELECT_CLASS} mt-1 block`} value={day} onChange={(e) => setDay(e.target.value)}>
                  <option value="">Select day</option>
                  {DAYS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
              </label>
              <label className="text-xs">Period
                <select className={`${SELECT_CLASS} mt-1 block`} value={period} onChange={(e) => setPeriod(e.target.value)}>
                  <option value="">Select period</option>
                  {PERIODS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </label>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {batchLabels.map((b) => (
                <div key={b} className="space-y-1">
                  <p className="text-xs text-muted-foreground">Faculty for batch {b}</p>
                  <FacultySearchSelect
                    faculty={faculty} value={facultyByBatch[b] ?? ""} placeholder="Select faculty"
                    onValueChange={(id) => setFacultyByBatch((m) => ({ ...m, [b]: id }))}
                  />
                </div>
              ))}
            </div>
            <Button disabled={busy || !complete} onClick={() => void place()}>Place Period</Button>
          </>
        )}

        {slots.length > 0 && (
          <ul className="space-y-2 border-t pt-3 text-sm">
            {slots.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <b>{dayName(s.day)} · Period {s.periodNumber}</b>
                  <span className="ml-2 text-xs text-muted-foreground">
                    {s.batches.map((b) => `${b.batch}${b.subjectCode ? ` · ${b.subjectCode}` : ""}: ${b.facultyName} (${b.studentCount})`).join(" | ")}
                  </span>
                </span>
                <Button size="sm" variant="outline" onClick={() => void remove(s.id)}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
