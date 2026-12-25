"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { toast } from "@/hooks/useToast";
import { dayShapeChanged } from "@/lib/timetable/timingRules";
import { copyBody, loadTimingRows, type TimingRow } from "./classTimingsData";

// Copies one course-year's hours, periods and breaks to others. Semester dates are never copied.
export function CopyTimingsDialog({ source, rows, onClose, onCopied }: { source: TimingRow; rows: TimingRow[]; onClose: () => void; onCopied: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // A year that follows shared timings is left out: copying would cut it loose from them.
  const targets = rows.filter((r) => r.key !== source.key && r.status !== "SHARED");
  const chosen = targets.filter((r) => picked.has(r.key));
  const overwritten = chosen.filter((r) => r.status === "SET");
  const losingPeriodTimes = overwritten.filter((r) => r.timing!.periods?.length && dayShapeChanged(r.timing!, source.timing!));

  const toggle = (key: string) => setPicked((p) => {
    const next = new Set(p);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  async function copy() {
    setBusy(true);
    try {
      // Read again first, so each year is saved with the semester dates it has now.
      const fresh = new Map((await loadTimingRows()).rows.map((r) => [r.key, r]));
      const failed: string[] = [];
      let reason = "";
      for (const target of chosen) {
        const res = await fetch("/api/college/course-year-timings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(copyBody(source.timing!, fresh.get(target.key) ?? target)),
        });
        if (!res.ok) {
          failed.push(`${target.departmentName} ${target.label}`);
          reason ||= ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "";
        }
      }
      if (failed.length) toast({ variant: "destructive", title: `Unable to copy to ${failed.join(", ")}.`, description: reason });
      else toast({ variant: "success", title: "Timings copied." });
      onCopied();
    } catch {
      toast({ variant: "destructive", title: "Unable to copy the timings. Try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && !busy && onClose()}
      title="Copy Timings"
      description={`Copy the hours, periods and breaks of ${source.departmentName} ${source.label} to the years you select. Semester dates are not copied.`}
      confirmLabel={chosen.length ? `Copy to ${chosen.length} ${chosen.length === 1 ? "Year" : "Years"}` : "Copy"}
      confirmDisabled={chosen.length === 0}
      loading={busy}
      onConfirm={copy}
    >
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => setPicked(new Set(targets.filter((r) => r.status === "NOT_SET").map((r) => r.key)))}>Select All Not Set</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setPicked(new Set())}>Clear</Button>
      </div>
      <div className="max-h-64 divide-y overflow-y-auto rounded-md border">
        {targets.map((r) => (
          <label key={r.key} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-accent">
            <Checkbox checked={picked.has(r.key)} onCheckedChange={() => toggle(r.key)} />
            <span className="flex-1">{r.departmentName} · {r.label}</span>
            <span className="text-xs text-muted-foreground">{r.status === "SET" ? "Set" : "Not Set"}</span>
          </label>
        ))}
        {targets.length === 0 && <p className="px-3 py-4 text-center text-sm text-muted-foreground">There is no other year to copy to.</p>}
      </div>
      {overwritten.length > 0 && (
        <p className="text-sm text-destructive">
          {overwritten.length} selected {overwritten.length === 1 ? "year is" : "years are"} already set and will be replaced.
          {losingPeriodTimes.length > 0 && ` Period-by-period times will also be replaced for ${losingPeriodTimes.map((r) => `${r.departmentName} ${r.label}`).join(", ")}.`}
        </p>
      )}
    </ConfirmDialog>
  );
}
