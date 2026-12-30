"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { useBulkAssign } from "./useBulkAssign";

/** Preview, then apply, a Move / Assign / Unassign of the ticked students. */
export function BulkMoveDialog({ bulk }: { bulk: ReturnType<typeof useBulkAssign> }) {
  const {
    bulkMode, bulkSectionId, setBulkSectionId, bulkPlan, isPreviewing, isBulkApplying, closeBulk, previewBulk, applyBulk,
    selectedStudents, selectedFromSummary, selectedYears, bulkTargetSections, bulkSectionLabels,
  } = bulk;
  return (
    <Dialog open={bulkMode !== null} onOpenChange={(open) => { if (!open && !isBulkApplying) closeBulk(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {bulkMode === "unassign"
              ? `Unassign ${selectedStudents.length} student${selectedStudents.length === 1 ? "" : "s"}`
              : `Move / Assign ${selectedStudents.length} student${selectedStudents.length === 1 ? "" : "s"}`}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">Currently: {selectedFromSummary || "—"}</p>

          {bulkMode === "move" && (
            <div className="space-y-2">
              <Label>Move to section</Label>
              <Select
                value={bulkSectionId}
                onValueChange={(v) => { setBulkSectionId(v); void previewBulk("move", v); }}
                disabled={bulkTargetSections.length === 0}
              >
                <SelectTrigger><SelectValue placeholder="Select section" /></SelectTrigger>
                <SelectContent>
                  {bulkTargetSections.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {(bulkSectionLabels.get(s.id) ?? s.name)} · {s.studentCount ?? 0} student{(s.studentCount ?? 0) === 1 ? "" : "s"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selectedYears.length > 1 ? (
                <p className="text-xs text-amber-600">
                  The selected students are from different years. Filter by Year so every selected student is in the same year, then try again.
                </p>
              ) : bulkTargetSections.length === 0 ? (
                <p className="text-xs text-amber-600">
                  No section can take all the selected students; they may belong to different branches, or no section exists for them yet. Select students of one branch, or create the section first.
                </p>
              ) : null}
            </div>
          )}

          {isPreviewing && <p className="text-sm text-muted-foreground">Checking…</p>}

          {bulkPlan && (
            <div className="space-y-3" data-testid="bulk-preview">
              <p className="text-sm">
                <strong>{bulkPlan.moves.length}</strong> will be {bulkMode === "unassign" ? "unassigned" : "moved"}
                {bulkPlan.skipped.length > 0 && <> · <strong className="text-amber-600">{bulkPlan.skipped.length}</strong> skipped</>}
              </p>
              {bulkPlan.moves.length > 0 && (
                <div className="max-h-44 overflow-y-auto rounded-md border divide-y text-sm">
                  {bulkPlan.moves.map((m) => (
                    <div key={m.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                      <span className="truncate"><span className="font-mono text-xs text-muted-foreground mr-2">{m.rollNumber || "—"}</span>{m.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{m.from || "Unassigned"} → {m.to || "Unassigned"}</span>
                    </div>
                  ))}
                </div>
              )}
              {bulkPlan.skipped.length > 0 && (
                <div className="max-h-32 overflow-y-auto rounded-md border border-amber-200 bg-amber-50/50 divide-y divide-amber-100 text-sm">
                  {bulkPlan.skipped.map((s) => (
                    <div key={s.id} className="px-3 py-1.5">
                      <span className="font-medium">{s.name}</span>
                      <span className="text-xs text-muted-foreground"> — {s.reason}</span>
                    </div>
                  ))}
                </div>
              )}
              {bulkPlan.skipped.length > 0 && bulkPlan.moves.length > 0 && (
                <p className="text-xs text-muted-foreground">Skipped students are not changed.</p>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={closeBulk} disabled={isBulkApplying}>Cancel</Button>
          <Button
            onClick={() => void applyBulk()}
            loading={isBulkApplying}
            disabled={isPreviewing || !bulkPlan || bulkPlan.moves.length === 0}
            variant={bulkMode === "unassign" ? "destructive" : "default"}
          >
            {bulkMode === "unassign" ? "Unassign" : "Move"}{bulkPlan && bulkPlan.moves.length > 0 ? ` ${bulkPlan.moves.length}` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
