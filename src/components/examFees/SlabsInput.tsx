"use client";

import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { stripLeadingZeros } from "@/lib/utils";

export type SlabDraft = { lastDate: string; fine: string };

/** Last date without fine, then the optional later dates each with a fine. */
export function FeeDates({ lastDate, slabs, onChange }: { lastDate: string; slabs: SlabDraft[]; onChange: (lastDate: string, slabs: SlabDraft[]) => void }) {
  const set = (i: number, patch: Partial<SlabDraft>) => onChange(lastDate, slabs.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <div className="space-y-2">
      <div className="max-w-xs space-y-1">
        <Label htmlFor="ef-last">Last Date Without Fine *</Label>
        <Input id="ef-last" type="date" value={lastDate} onChange={(e) => onChange(e.target.value, slabs)} />
      </div>
      {slabs.map((s, i) => (
        <div key={i} className="flex flex-wrap items-end gap-2">
          <div className="space-y-1"><Label>Then Up To</Label><Input type="date" value={s.lastDate} min={(i ? slabs[i - 1].lastDate : lastDate) || undefined} onChange={(e) => set(i, { lastDate: e.target.value })} /></div>
          <div className="space-y-1"><Label>Fine (₹)</Label><Input className="w-28" inputMode="numeric" value={s.fine} onChange={(e) => set(i, { fine: stripLeadingZeros(e.target.value.replace(/\D/g, "")) })} /></div>
          <Button type="button" variant="ghost" size="icon" aria-label="Remove late fee date" onClick={() => onChange(lastDate, slabs.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
        </div>
      ))}
      {slabs.length < 5 && (
        <Button type="button" variant="outline" size="sm" onClick={() => onChange(lastDate, [...slabs, { lastDate: "", fine: "" }])}><Plus className="mr-1 h-4 w-4" />Add Late Fee Date</Button>
      )}
      <p className="text-xs text-muted-foreground">Payment closes after the last date entered here.</p>
    </div>
  );
}
