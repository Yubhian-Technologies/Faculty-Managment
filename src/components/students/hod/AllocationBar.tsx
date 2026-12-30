"use client";

import { ArrowRightLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Applied } from "./listFilters";
import type { BulkMode, StudentRow } from "./types";

/** Which list the Allocation view shows: this HOD's students, or (view only) those still held by a Freshman's Department. */
export function FreshmanViewSwitch({ freshmanView, setFreshmanView, freshmanDeptOptions }: {
  freshmanView: string; setFreshmanView: (v: string) => void; freshmanDeptOptions: string[];
}) {
  const isFreshmanView = freshmanView !== "none";
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted p-3">
      <span className="shrink-0 text-xs font-medium text-muted-foreground">Freshman&apos;s Department</span>
      <Select value={freshmanView} onValueChange={setFreshmanView}>
        <SelectTrigger className="w-full sm:w-64"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="none">My Students</SelectItem>
          {freshmanDeptOptions.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
        </SelectContent>
      </Select>
      {isFreshmanView && (
        <span className="text-xs text-muted-foreground">
          These students are pre-registered to your department but still held by {freshmanView}. View only until they are distributed or promoted.
        </span>
      )}
    </div>
  );
}

/** Move / Assign / Unassign the ticked students, and select or list a Regd. No range. */
export function AllocationBar({
  selectedStudents, selectedFromSummary, selectedPlacedCount, openBulk, clearSelection, hasLoaded, unassignedTotal,
  selectAllUnassigned, isSelecting, rollFrom, setRollFrom, rollTo, setRollTo, handleLoad, isFetching, isLoading,
  selectRollRange, applied,
}: {
  selectedStudents: StudentRow[]; selectedFromSummary: string; selectedPlacedCount: number; openBulk: (mode: BulkMode) => void;
  clearSelection: () => void; hasLoaded: boolean; unassignedTotal: number; selectAllUnassigned: () => Promise<void>; isSelecting: boolean;
  rollFrom: string; setRollFrom: (v: string) => void; rollTo: string; setRollTo: (v: string) => void;
  handleLoad: (range?: { rollFrom: string; rollTo: string }) => void; isFetching: boolean; isLoading: boolean;
  selectRollRange: () => Promise<void>; applied: Applied | null;
}) {
  return (
      <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted p-3" data-testid="bulk-action-bar">
        {selectedStudents.length > 0 ? (
          <>
            <span className="text-sm font-medium">{selectedStudents.length} selected</span>
            <span className="text-xs text-muted-foreground">{selectedFromSummary}</span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => openBulk("move")}>
                <ArrowRightLeft className="h-3.5 w-3.5 mr-1.5" />Move / Assign to section
              </Button>
              {selectedPlacedCount > 0 && (
                <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => openBulk("unassign")}>
                  Unassign
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={clearSelection}>Clear</Button>
            </div>
          </>
        ) : (
          <>
            <span className="text-xs text-muted-foreground">
              Tick students to move or assign them to a section together.
            </span>
            {hasLoaded && unassignedTotal > 0 && (
              <Button size="sm" variant="outline" className="ml-auto" onClick={() => void selectAllUnassigned()} disabled={isSelecting}>
                Select all {unassignedTotal} unassigned
              </Button>
            )}
          </>
        )}
        <div className="flex w-full flex-wrap items-center gap-2 border-t pt-2 mt-1">
          <span className="shrink-0 text-xs text-muted-foreground">Select by Regd. No. range</span>
          <Input
            aria-label="From Regd. No."
            value={rollFrom}
            onChange={(e) => setRollFrom(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleLoad(); }}
            className="h-8 w-36"
          />
          <span className="text-xs text-muted-foreground">to</span>
          <Input
            aria-label="To Regd. No."
            value={rollTo}
            onChange={(e) => setRollTo(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleLoad(); }}
            className="h-8 w-36"
          />
          {/* View Range lists only that block of Regd. Nos (either end may be
              blank); Select Range ticks them in the list as before. */}
          <Button size="sm" disabled={(!rollFrom.trim() && !rollTo.trim()) || isFetching || isLoading} onClick={() => handleLoad()}>
            View Range
          </Button>
          <Button size="sm" variant="outline" disabled={!rollFrom.trim() || !rollTo.trim() || isSelecting} onClick={() => void selectRollRange()}>
            Select Range
          </Button>
          {(rollFrom || rollTo) && (
            <Button
              size="sm"
              variant="ghost"
              disabled={isFetching || isLoading}
              onClick={() => {
                setRollFrom("");
                setRollTo("");
                if (applied?.rollFrom || applied?.rollTo) handleLoad({ rollFrom: "", rollTo: "" });
              }}
            >
              Clear range
            </Button>
          )}
          {(applied?.rollFrom || applied?.rollTo) && (
            <span className="text-xs text-muted-foreground">
              Showing Regd. No {applied.rollFrom || "start"} - {applied.rollTo || "end"}
            </span>
          )}
        </div>
      </div>
  );
}
