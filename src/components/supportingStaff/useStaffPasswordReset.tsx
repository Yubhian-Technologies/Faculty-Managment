"use client";

import { useState } from "react";
import { KeyRound } from "lucide-react";
import type { Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ResetStaffPasswordDialog } from "@/components/supportingStaff/ResetStaffPasswordDialog";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import type { SupportingStaffMember } from "@/types";

/**
 * Password reset on a Supporting Staff list: a key button per row, tick boxes with a bar for several at once, and the
 * dialog. `canReset` decides who gets them; the route has the same rule.
 */
export function useStaffPasswordReset<T extends Record<string, unknown> & SupportingStaffMember>(
  rows: T[], canReset: (row: T) => boolean,
) {
  const [resetting, setResetting] = useState<T[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const resettable = rows.filter(canReset);
  const chosen = resettable.filter((s) => selected.has(s.id));

  function tick(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id); else next.delete(id);
      return next;
    });
  }

  const selectColumn: Column<T> = {
    key: "select",
    header: (
      <Checkbox
        aria-label={`Select all ${resettable.length} listed staff who have a login`}
        title="Select all listed"
        disabled={resettable.length === 0}
        checked={resettable.length > 0 && chosen.length === resettable.length ? true : chosen.length > 0 ? "indeterminate" : false}
        onCheckedChange={(v) => setSelected(new Set(v === true ? resettable.map((s) => s.id) : []))}
      />
    ),
    excludeFromCsv: true,
    className: "w-10",
    render: (row) => canReset(row) && (
      <span onClick={(e) => e.stopPropagation()}>
        <Checkbox
          aria-label={`Select ${supportingStaffDisplayName(row)}`}
          checked={selected.has(row.id)}
          onCheckedChange={(v) => tick(row.id, v === true)}
        />
      </span>
    ),
  };

  const rowButton = (row: T) => canReset(row) && (
    <Button
      variant="ghost"
      size="sm"
      className="h-8 w-8 p-0"
      title="Reset Password"
      onClick={(e) => { e.stopPropagation(); setResetting([row]); }}
    >
      <KeyRound className="h-4 w-4" /><span className="sr-only">Reset Password</span>
    </Button>
  );

  const bar = chosen.length > 0 && (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
      <p className="mr-auto text-sm font-medium">{chosen.length} selected</p>
      <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>Clear</Button>
      <Button size="sm" onClick={() => setResetting(chosen)}>
        <KeyRound className="h-4 w-4 mr-2" />Reset Password
      </Button>
    </div>
  );

  const dialog = resetting && (
    <ResetStaffPasswordDialog
      staff={resetting.map((s) => ({ id: s.id, name: supportingStaffDisplayName(s) }))}
      onClose={() => setResetting(null)}
      // Only the failed ones stay ticked; a single-row reset leaves the ticks alone.
      onDone={resetting.length > 1 ? (failed) => setSelected(new Set(failed)) : undefined}
    />
  );

  return { selectColumn, rowButton, bar, dialog, clearSelection: () => setSelected(new Set()) };
}
