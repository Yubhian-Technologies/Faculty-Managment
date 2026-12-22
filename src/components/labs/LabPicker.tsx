"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, FlaskConical } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DAY_LABELS, type DayOfWeek } from "@/types";
import { labsApi, type LabAvailability } from "@/components/labs/labsApi";

// Picks the lab a practical period is held in. It lists the labs the section's department may use (its own, then
// those shared with it) and, for the periods in question, tags each lab that another section already holds. A busy
// lab can still be chosen - the warning names who has it - because two sections may deliberately share one big lab.

interface Props {
  sectionId: string;
  /** The periods the lab is for. Empty = just list the labs (nothing to compare against yet). */
  cells: { day: string; period: number }[];
  value: string;
  onChange: (labId: string) => void;
  label?: string;
  disabled?: boolean;
  /** Show the optional "Lab" label and a hint under the field. Off when the caller draws its own. */
  showHint?: boolean;
}

export const labTitle = (l: Pick<LabAvailability, "name" | "roomCode">) => (l.roomCode ? `${l.roomCode} ${l.name}` : l.name);

export function LabPicker({ sectionId, cells, value, onChange, label = "Lab (optional)", disabled, showHint = true }: Props) {
  const [labs, setLabs] = useState<LabAvailability[] | null>(null);
  const [error, setError] = useState("");
  // Re-fetched only when the set of periods really changes (the array identity changes on every parent render).
  const cellsKey = useMemo(() => cells.map((c) => `${c.day}:${c.period}`).sort().join(","), [cells]);

  useEffect(() => {
    if (!sectionId) return;
    let cancelled = false;
    setError("");
    labsApi.availability(sectionId, cellsKey ? cellsKey.split(",").map((k) => ({ day: k.split(":")[0], period: Number(k.split(":")[1]) })) : [])
      .then((r) => { if (!cancelled) setLabs(r.labs); })
      .catch((e: Error) => { if (!cancelled) { setLabs([]); setError(e.message); } });
    return () => { cancelled = true; };
  }, [sectionId, cellsKey]);

  const own = (labs ?? []).filter((l) => !l.shared);
  const shared = (labs ?? []).filter((l) => l.shared);
  const selected = (labs ?? []).find((l) => l.id === value);
  const item = (l: LabAvailability) => (
    <SelectItem key={l.id} value={l.id}>
      {labTitle(l)}{l.conflicts.length > 0 ? " - busy" : ""}
    </SelectItem>
  );

  return (
    <div className="space-y-1.5">
      <Label className="flex items-center gap-1.5 text-xs"><FlaskConical className="h-3.5 w-3.5 text-muted-foreground" />{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled || labs === null || (labs.length === 0)}>
        <SelectTrigger onClear={value ? () => onChange("") : undefined} aria-label={label}>
          <SelectValue placeholder={labs === null ? "Loading labs..." : labs.length === 0 ? "No labs available" : "Select a lab"} />
        </SelectTrigger>
        <SelectContent>
          {own.length > 0 && <SelectGroup><SelectLabel>This department</SelectLabel>{own.map(item)}</SelectGroup>}
          {shared.length > 0 && <SelectGroup><SelectLabel>Shared with this department</SelectLabel>{shared.map(item)}</SelectGroup>}
        </SelectContent>
      </Select>

      {error && <p className="text-xs text-destructive">{error}</p>}
      {labs !== null && labs.length === 0 && !error && (
        <p className="text-xs text-muted-foreground">No labs have been added for this department yet. The HOD adds them under Department &gt; Labs.</p>
      )}
      {selected && selected.conflicts.length > 0 && (
        <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900" role="status">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div className="space-y-0.5">
            <p className="font-medium">{labTitle(selected)} is already used at {selected.conflicts.length === 1 ? "this time" : "these times"}. You can still choose it.</p>
            {selected.conflicts.slice(0, 4).map((c, i) => (
              <p key={i}>{c.sectionName} - {c.subjectName}, {DAY_LABELS[c.day as DayOfWeek] ?? c.day}{c.time ? ` ${c.time}` : ""}</p>
            ))}
            {selected.conflicts.length > 4 && <p>and {selected.conflicts.length - 4} more.</p>}
          </div>
        </div>
      )}
      {showHint && !selected && labs !== null && labs.length > 0 && (
        <p className="text-[11px] text-muted-foreground">Labs already used at the chosen times are tagged busy.</p>
      )}
    </div>
  );
}
