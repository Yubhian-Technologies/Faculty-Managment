"use client";

import { useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { missedKey, periodLabelOf, useMissedClasses, type Missed } from "@/components/attendance/MissedClassesCard";
import { groupMissedPeriods } from "@/lib/studentAttendance/lateMark";
import { dmy } from "@/lib/utils";
import type { StudentAttendanceSession } from "@/types";

export interface LatePeriod {
  missed: Missed;
  session: StudentAttendanceSession & { id: string };
}

// First step of the Mark Class Late page: which class it is and why it is late. "Open Class List" opens every period of
// the class (POST student-attendance with lateMark) and hands them to the page's attendance sheet.
export function LateMarkReason({ lateKey, opened, onOpened }: { lateKey: string; opened: boolean; onOpened: (date: string, periods: LatePeriod[]) => void }) {
  const q = useMissedClasses();
  const found = useMemo(() => groupMissedPeriods(q.data?.periods ?? []).find((g) => missedKey(g) === lateKey), [q.data?.periods, lateKey]);
  // Kept once the list is open: the list is re-read in the background and may no longer hold this class.
  const [kept, setKept] = useState(found);
  const group = kept ?? found;
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openList() {
    if (!group) return;
    setBusy(true); setError(null);
    try {
      const results = await Promise.all(
        group.periods.map(async (p) => {
          const res = await fetch("/api/college/student-attendance", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ assignmentId: p.assignmentId, date: p.date, periodNumber: p.periodNumber, lateMark: { reason: reason.trim() } }),
          });
          const d = (await res.json().catch(() => ({}))) as { session?: StudentAttendanceSession & { id: string }; error?: string; code?: string };
          return { missed: p, ok: res.ok, status: res.status, code: d.code, session: d.session, error: d.error };
        }),
      );
      const already = results.some((r) => r.status === 409 && r.code === "ALREADY_MARKED");
      const failed = results.find((r) => !r.ok || !r.session);
      if (!already && failed) {
        const prefix = group.periods.length > 1 ? `Period ${failed.missed.periodNumber}: ` : "";
        setError(`${prefix}${failed.error ?? "Unable to open the class list. Try again."}`);
        return;
      }
      const periods = results
        .filter((r) => r.session && r.session.status !== "SUBMITTED")
        .map((r) => ({ missed: r.missed, session: r.session! }))
        .sort((a, b) => a.missed.periodNumber - b.missed.periodNumber);
      if (periods.length === 0) {
        toast({ title: "This class was already submitted." });
        return;
      }
      if (periods.every((p) => !p.session.entries?.length)) {
        setError("This class has no students to mark.");
        return;
      }
      setKept(group);
      onOpened(group.date, periods);
    } catch {
      setError("Unable to open the class list. Check the connection and try again.");
    } finally { setBusy(false); }
  }

  if (!group) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          {q.isLoading ? "Loading…" : q.isError ? "Unable to load missed classes. Try again." : "This class is not in your missed classes. It may already be submitted."}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div>
          <p className="text-base font-medium">{group.subjectName} · {[group.department, group.sectionName].filter(Boolean).join(" ")}{group.labBatch ? ` · Batch ${group.labBatch}` : ""}</p>
          <p className="text-xs text-muted-foreground">{dmy(group.date)} · {periodLabelOf(group)} · {group.startTime}–{group.endTime}</p>
        </div>
        {group.blocked ? (
          <p className="text-sm text-muted-foreground">{group.blocked}</p>
        ) : opened ? (
          <p className="text-sm"><span className="text-muted-foreground">Reason for Marking Late: </span>{reason}</p>
        ) : (
          <>
            <div className="space-y-2">
              <Label htmlFor="late-reason">Reason for Marking Late</Label>
              <Textarea id="late-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why the attendance was not posted on time" />
              <p className="text-xs text-muted-foreground">The HOD of this class&apos;s department sees the reason.</p>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <div className="flex justify-end">
              <Button disabled={busy || !reason.trim()} onClick={() => void openList()}>{busy ? "Opening…" : "Open Class List"}</Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
