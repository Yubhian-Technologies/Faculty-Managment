"use client";

import { Check, Minus, Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { MAPPING_TARGETS, PROGRAM_OUTCOMES } from "@/lib/midBank/constants";

/** "Number of units: [-] 5 [+]" - typing a number works too. */
export function CountInput({
  id,
  label,
  value,
  max,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  max: number;
  disabled?: boolean;
  onChange: (n: number) => void;
}) {
  const set = (n: number) => onChange(Math.max(1, Math.min(max, Math.floor(n || 1))));
  return (
    <div className="flex items-center gap-3">
      <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
      <div className="flex items-center rounded-lg border bg-background shadow-xs">
        <button
          type="button"
          aria-label={`Fewer - ${label}`}
          disabled={disabled || value <= 1}
          onClick={() => set(value - 1)}
          className="grid h-8 w-8 place-items-center rounded-l-lg text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <Input
          id={id}
          type="number"
          min={1}
          max={max}
          value={value}
          disabled={disabled}
          className="h-8 w-12 rounded-none border-0 border-x px-0 text-center font-semibold shadow-none [appearance:textfield] focus-visible:ring-0 [&::-webkit-inner-spin-button]:appearance-none"
          onChange={(e) => set(Number(e.target.value))}
        />
        <button
          type="button"
          aria-label={`More - ${label}`}
          disabled={disabled || value >= max}
          onClick={() => set(value + 1)}
          className="grid h-8 w-8 place-items-center rounded-r-lg text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
      <span className="text-xs text-muted-foreground">max {max}</span>
    </div>
  );
}

/** One CO's POs / PSOs as toggle chips (PO1-PO11, PSO1, PSO2); hover a chip for the PO's title. */
export function MappingChips({
  co,
  value,
  onChange,
  disabled,
}: {
  co: string;
  value: string[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={`POs and PSOs for ${co}`} className="flex flex-wrap gap-1.5">
      {MAPPING_TARGETS.map((t) => {
        const on = value.includes(t);
        const pso = t.startsWith("PSO");
        return (
          <button
            key={t}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            title={PROGRAM_OUTCOMES.find((p) => p.id === t)?.title ?? "Programme-specific outcome"}
            onClick={() =>
              onChange(
                on
                  ? value.filter((x) => x !== t)
                  : [...value, t].sort((a, b) => MAPPING_TARGETS.indexOf(a) - MAPPING_TARGETS.indexOf(b)),
              )
            }
            className={cn(
              "inline-flex h-8 min-w-14 items-center justify-center gap-1 rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60",
              on
                ? "border-primary bg-primary text-primary-foreground shadow-sm"
                : cn("bg-background text-muted-foreground hover:border-primary/50 hover:text-foreground", pso && "border-dashed"),
            )}
          >
            {on && <Check className="h-3 w-3" />}
            {t}
          </button>
        );
      })}
    </div>
  );
}
