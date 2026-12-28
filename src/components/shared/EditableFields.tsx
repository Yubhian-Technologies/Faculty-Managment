"use client";

import { useState, type ReactNode } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Settings that read as values until Edit is pressed. Cancel puts the values back as they were.

export function useEditGate<T>(value: T, restore: (value: T) => void) {
  const [before, setBefore] = useState<{ value: T } | null>(null);
  return {
    editing: before !== null,
    edit: () => setBefore({ value }),
    cancel: () => {
      if (before) restore(before.value);
      setBefore(null);
    },
    /** Call after a successful save. */
    done: () => setBefore(null),
  };
}

type Gate = ReturnType<typeof useEditGate<never>> | { editing: boolean; edit: () => void; cancel: () => void };

// Disabled controls look like plain values; anything marked data-edit-only (add / remove controls) is hidden.
const VIEW = "[&_input:disabled]:border-transparent [&_input:disabled]:bg-muted/50 [&_input:disabled]:cursor-default [&_input:disabled]:opacity-100 [&_button:disabled]:cursor-default [&_button:disabled]:opacity-100 [&_[data-edit-only]]:hidden";

export function ViewFields({ editing, className, children }: { editing: boolean; className?: string; children: ReactNode }) {
  return <fieldset disabled={!editing} className={cn("min-w-0 space-y-4", className, !editing && VIEW)}>{children}</fieldset>;
}

export function EditActions({ gate, onSave, saving, saveDisabled, canEdit = true, saveLabel = "Save", note }: {
  gate: Gate;
  onSave: () => void;
  saving?: boolean;
  saveDisabled?: boolean;
  /** False while the values are not loaded, or for someone who may only view them. */
  canEdit?: boolean;
  saveLabel?: string;
  note?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-muted-foreground">{note}</p>
      {gate.editing ? (
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={gate.cancel} disabled={saving}>Cancel</Button>
          <Button type="button" onClick={onSave} loading={saving} disabled={saveDisabled}>{saveLabel}</Button>
        </div>
      ) : canEdit ? (
        <Button type="button" variant="outline" onClick={gate.edit}><Pencil className="size-4" />Edit</Button>
      ) : null}
    </div>
  );
}

export function EditableFields({ className, children, ...actions }: Parameters<typeof EditActions>[0] & { className?: string; children: ReactNode }) {
  return (
    <div className="space-y-4">
      <ViewFields editing={actions.gate.editing} className={className}>{children}</ViewFields>
      <EditActions {...actions} />
    </div>
  );
}
