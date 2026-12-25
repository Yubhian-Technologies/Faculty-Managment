"use client";

import { useCallback, useEffect, useState } from "react";
import { ElectiveAttendanceMarker } from "@/components/openElectives/ElectiveAttendanceMarker";
import type { MissedProgrammePeriod } from "@/lib/programmes/missed";

// The faculty member's missed Honors / Minor periods, posted late with a reason. Renders nothing when there are none.
export function ProgrammeMissedClasses() {
  const [periods, setPeriods] = useState<MissedProgrammePeriod[]>([]);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => fetch("/api/college/programme-attendance/late")
    .then(async (r) => { if (!r.ok) throw new Error(); return r.json() as Promise<{ periods: MissedProgrammePeriod[] }>; })
    .then((j) => setPeriods(j.periods))
    .catch(() => setFailed(true)), []);
  useEffect(() => { void load(); }, [load]);

  if (failed) return <p className="text-sm text-destructive">Unable to load missed Honors and Minor classes. Reload the page.</p>;
  return (
    <ElectiveAttendanceMarker
      late
      onSaved={() => void load()}
      periods={periods.map((p) => ({
        groupId: p.classId, batch: p.batch, subjectId: "", subjectName: `${p.kind} · ${p.subjectName}`, subjectCode: "",
        periodNumber: p.periodNumber, date: p.date, startTime: p.startTime, endTime: p.endTime, closeTime: "",
        phase: "ENDED", isOpen: !p.blocked, blocked: p.blocked, submitted: false, sections: [],
      }))}
    />
  );
}
