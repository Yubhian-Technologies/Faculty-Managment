"use client";

import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cascadeFilters, type FilterLevel, type FilterOption } from "@/lib/filters/cascade";
import { cn } from "@/lib/utils";

// Separate, cascading filters in place of one dropdown that packs several fields (lib/filters/cascade.ts).

// A Select item cannot have an empty value.
const EMPTY = "__empty__";
const ALL = "__all__";
export const FILTER_GRID = "grid gap-3 sm:grid-cols-2 lg:grid-cols-4";

/** The dropdowns themselves; the host keeps the choices. `onPick` gets undefined for "All". */
export function FilterFields<T>({ levels, options, selected, onPick, idPrefix, disabled, className = FILTER_GRID }: {
  levels: FilterLevel<T>[];
  options: Record<string, FilterOption[]>;
  selected: Record<string, string | undefined>;
  onPick: (key: string, value: string | undefined) => void;
  idPrefix: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={cn(className)}>
      {levels.map((l) => {
        const value = selected[l.key];
        return (
          <div key={l.key} className="min-w-0 space-y-1.5">
            <Label htmlFor={`${idPrefix}-${l.key}`}>{l.label}</Label>
            <Select
              value={value === undefined ? (l.all ? ALL : "") : value || EMPTY}
              onValueChange={(v) => onPick(l.key, v === ALL ? undefined : v === EMPTY ? "" : v)}
              disabled={disabled || options[l.key].length === 0}
            >
              <SelectTrigger id={`${idPrefix}-${l.key}`}><SelectValue placeholder={`Select ${l.label}`} /></SelectTrigger>
              <SelectContent className="max-h-72">
                {l.all && <SelectItem value={ALL}>{l.all}</SelectItem>}
                {options[l.key].map((o) => <SelectItem key={o.value || EMPTY} value={o.value || EMPTY}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        );
      })}
    </div>
  );
}

/** Picks one item through its filters: controlled by the item's id, like the single dropdown it replaces. */
export function CascadeSelect<T>({ items, levels, getId, value, onChange, autoFirst, idPrefix, disabled, className }: {
  items: T[];
  levels: FilterLevel<T>[];
  getId: (item: T) => string;
  value: string;
  /** "" while the filters do not yet point at one item. */
  onChange: (id: string) => void;
  autoFirst?: boolean;
  idPrefix: string;
  disabled?: boolean;
  className?: string;
}) {
  const [picks, setPicks] = useState<Record<string, string | undefined>>({});
  // The chosen item decides what the filters show; while there is none, the person's picks do.
  const current = items.find((i) => getId(i) === value);
  const view = cascadeFilters(items, levels, current ? Object.fromEntries(levels.map((l) => [l.key, l.value(current)])) : picks, autoFirst);
  const resolved = view.item ? getId(view.item) : "";

  // Filters that already point at one item (a single option at every level) choose it.
  useEffect(() => {
    if (!current && resolved) onChange(resolved);
    // onChange is the host's handler; a new one each render must not re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, resolved]);

  function pick(key: string, v: string | undefined) {
    const next = cascadeFilters(items, levels, { ...view.selected, [key]: v }, autoFirst);
    setPicks(next.selected);
    const id = next.item ? getId(next.item) : "";
    if (id !== value) onChange(id);
  }

  return <FilterFields levels={levels} options={view.options} selected={view.selected} onPick={pick} idPrefix={idPrefix} disabled={disabled} className={className} />;
}
