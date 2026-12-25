"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { LabPicker } from "@/components/labs/LabPicker";
import { DAY_LABELS, type DayOfWeek, type DraftSlot } from "@/types";

// "Set lab": for the periods picked on the grid, which laboratory a practical subject is held in. Works on the draft
// like every other edit (Edit, change, Publish); the lab picker tags labs another section already holds at those times.

interface Props {
  onOpenChange: (open: boolean) => void;
  sectionId: string;
  semesterBody: { semester?: number };
  cells: { day: DayOfWeek; period: number }[];
  /** The subjects held by every picked cell. */
  subjects: { id: string; name: string }[];
  /** A draft assignment id of `subjectId` in the picked cells (the API checks access against it). */
  assignmentIdFor: (subjectId: string) => string | undefined;
  /** The lab the picked periods already hold, when they all share one ("" otherwise). */
  currentLabIdFor: (subjectId: string) => string;
  onApplied: (slots: DraftSlot[]) => void;
}

export function AssignLabDialog({ onOpenChange, sectionId, semesterBody, cells, subjects, assignmentIdFor, currentLabIdFor, onApplied }: Props) {
  const [subjectId, setSubjectId] = useState(subjects.length === 1 ? subjects[0].id : "");
  const [labId, setLabId] = useState(subjects.length === 1 ? currentLabIdFor(subjects[0].id) : "");
  const [busy, setBusy] = useState(false);

  function pickSubject(id: string) {
    setSubjectId(id);
    setLabId(currentLabIdFor(id));
  }

  async function apply() {
    const assignmentId = assignmentIdFor(subjectId);
    if (!assignmentId) { toast({ variant: "destructive", title: "Unable to set the lab", description: "Select a subject." }); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/college/timetable/draft", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sectionId, ...semesterBody, action: "lab", assignmentId, subjectId,
          cells: cells.map((c) => ({ day: c.day, period: c.period })),
          labId: labId || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { slots?: DraftSlot[]; error?: string };
      if (!res.ok || !json.slots) {
        toast({ variant: "destructive", title: "Unable to set the lab", description: json.error });
        return;
      }
      onApplied(json.slots);
      toast({ variant: "success", title: labId ? "Lab set in the draft" : "Lab removed in the draft", description: "Publish the timetable to make it live." });
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }

  const cellsText = Array.from(new Set(cells.map((c) => c.day)))
    .map((d) => `${DAY_LABELS[d]} ${cells.filter((c) => c.day === d).map((c) => c.period).sort((a, b) => a - b).join(", ")}`)
    .join(" · ");

  return (
    <Dialog open onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Set lab</DialogTitle>
          <DialogDescription>
            {cellsText}. Choose the laboratory this subject is held in for these periods. Leave it empty to remove the lab.
          </DialogDescription>
        </DialogHeader>

        {subjects.length === 0 ? (
          <p className="text-sm text-muted-foreground">The selected periods have no subject in common. Cancel and select periods that hold the same subject.</p>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Subject</Label>
              <Select value={subjectId} onValueChange={pickSubject}>
                <SelectTrigger><SelectValue placeholder="Select a subject" /></SelectTrigger>
                <SelectContent>{subjects.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {subjectId && (
              <LabPicker sectionId={sectionId} cells={cells} value={labId} onChange={setLabId} label="Lab" />
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={() => void apply()} loading={busy} disabled={!subjectId || subjects.length === 0}>
            {labId ? "Set lab" : "Remove lab"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
