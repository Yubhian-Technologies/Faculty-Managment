"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

// Asked before every faculty timetable download: should the semesters that have not started yet be in the file too?
// (After Class-Work End the current timetable is empty, and the next semester's is the one people need.)
export function IncludeUpcomingDialog({
  open, onCancel, onConfirm, title = "Download Timetable", chooseType = false,
}: { open: boolean; onCancel: () => void; onConfirm: (includeUpcoming: boolean, daily: boolean) => void; title?: string; chooseType?: boolean }) {
  const [include, setInclude] = useState(true);
  const [daily, setDaily] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>The file has the timetable of the semesters running this week.</DialogDescription>
        </DialogHeader>
        {chooseType && (
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Timetable type">
            {([[false, "Sem Timetable"], [true, "Daily Timetable"]] as const).map(([k, label]) => (
              <Button key={label} type="button" size="sm" variant={daily === k ? "default" : "outline"} role="tab" aria-selected={daily === k} onClick={() => setDaily(k)}>{label}</Button>
            ))}
            <span className="w-full text-xs text-muted-foreground">
              {daily ? "This week's timetable with leave substitutions and adjustments." : "The timetable as scheduled for the semester, excluding leave substitutions."}
            </span>
          </div>
        )}
        <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm">
          <Checkbox checked={include} onCheckedChange={(v) => setInclude(v === true)} className="mt-0.5" />
          <span>
            <span className="font-medium">Include the upcoming timetable also</span>
            <span className="block text-xs text-muted-foreground">
              Adds a page for each year&apos;s next semester that has not started yet, labelled with its class-work start date.
              Nothing is added for a person who has no upcoming semester placed.
            </span>
          </span>
        </label>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button onClick={() => onConfirm(include, chooseType && daily)}>Download</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
