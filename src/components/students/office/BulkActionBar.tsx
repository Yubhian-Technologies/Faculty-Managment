"use client";

import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Shown once at least one student is selected. "Select all N matching" is how a whole filtered list is picked. */
export function BulkActionBar({ selectedCount, allPageSelected, total, isSelectingAll, onSelectAll, onClear, onCreateLogins, isCreatingLogins }: {
  selectedCount: number; allPageSelected: boolean; total: number; isSelectingAll: boolean;
  onSelectAll: () => void; onClear: () => void; onCreateLogins: () => void; isCreatingLogins: boolean;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>
          <strong className="text-foreground">{selectedCount}</strong> student{selectedCount === 1 ? "" : "s"} selected
        </span>
        {allPageSelected && selectedCount < total && (
          <Button variant="link" size="sm" className="h-auto p-0" onClick={onSelectAll} disabled={isSelectingAll}>
            {isSelectingAll ? "Selecting…" : `Select all ${total} matching`}
          </Button>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onClear}>Clear selection</Button>
        <Button variant="outline" size="sm" onClick={onCreateLogins} loading={isCreatingLogins}>
          <KeyRound className="h-4 w-4 mr-2" />Create Logins
        </Button>
      </div>
    </div>
  );
}
