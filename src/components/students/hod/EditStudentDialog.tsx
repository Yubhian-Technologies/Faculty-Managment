"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { StudentLifecycleActions } from "@/components/students/StudentLifecycleActions";
import { studentStatusLabel } from "@/lib/students/statusLabel";
import type { StudentRow } from "./types";

interface Props {
  editTarget: StudentRow | null;
  setEditTarget: (s: StudentRow | null) => void;
  editRoll: string;
  setEditRoll: (v: string) => void;
  /** After Detain / Discontinue / Place from this dialog. */
  onStandingChanged: () => void;
  editLabBatch: string;
  setEditLabBatch: (v: string) => void;
  editLabBatchSuggestions: string[];
  isSavingEdit: boolean;
  handleSaveEdit: () => Promise<void> | void;
}

// The HOD Students page's "edit a student" dialog (Regd. No, lab batch, and the lifecycle actions).
export function EditStudentDialog({
  editTarget, setEditTarget, editRoll, setEditRoll, onStandingChanged,
  editLabBatch, setEditLabBatch, editLabBatchSuggestions, isSavingEdit, handleSaveEdit,
}: Props) {
  return (
    <Dialog open={!!editTarget} onOpenChange={(open) => { if (!open) setEditTarget(null); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editTarget?.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            {editTarget?.department} · Year {editTarget?.year} · {editTarget?.section ? `Section ${editTarget.section}` : "Unassigned"}
          </p>
          <div className="space-y-2">
            <Label htmlFor="edit-roll">Regd. No</Label>
            <Input
              id="edit-roll"
              value={editRoll}
              onChange={(e) => setEditRoll(e.target.value)}
              placeholder="21A91A0501"
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">The student&apos;s unique Regd. No. It can be corrected, but must not be used by any other student.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-lab-batch">Lab Batch</Label>
            <Input
              id="edit-lab-batch"
              list="edit-lab-batch-suggestions"
              value={editLabBatch}
              onChange={(e) => setEditLabBatch(e.target.value)}
              placeholder="Batch 1"
              autoComplete="off"
            />
            <datalist id="edit-lab-batch-suggestions">
              {editLabBatchSuggestions.map((label) => <option key={label} value={label} />)}
            </datalist>
            <p className="text-xs text-muted-foreground">The lab batch this student attends for practical subjects. It must match the batch label in the timetable exactly. Leave blank if the section&apos;s labs are not divided.</p>
          </div>
          {editTarget && (
            <div className="space-y-2">
              <p className="text-sm font-medium">Status: {studentStatusLabel(editTarget)}</p>
              <StudentLifecycleActions student={editTarget} canReinstate={false} onChanged={onStandingChanged} />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setEditTarget(null)}>Cancel</Button>
          <Button onClick={() => void handleSaveEdit()} loading={isSavingEdit}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
