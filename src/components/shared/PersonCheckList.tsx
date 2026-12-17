"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import type { PersonOption } from "./PersonSearchSelect";

// A tick-list of people with a search box above it (the multi-select
// counterpart of PersonSearchSelect). Ticked people stay ticked while the
// search narrows the list.
export function PersonCheckList({
  options, selected, onChange, className,
}: {
  options: PersonOption[];
  selected: string[];
  onChange: (ids: string[]) => void;
  className?: string;
}) {
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const visible = q ? options.filter((o) => o.label.toLowerCase().includes(q) || (o.hint ?? "").toLowerCase().includes(q)) : options;
  const toggle = (id: string, on: boolean) => onChange(on ? [...selected, id] : selected.filter((x) => x !== id));
  return (
    <div className={className}>
      <div className="relative mb-2">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input className="pl-8" placeholder="Search by name…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="max-h-64 space-y-2 overflow-y-auto">
        {visible.length === 0 && <p className="text-sm text-muted-foreground">{options.length === 0 ? "No one available." : "No match."}</p>}
        {visible.map((o) => (
          <label key={o.value} className="flex items-center gap-2 text-sm">
            <Checkbox checked={selected.includes(o.value)} disabled={o.disabled} onCheckedChange={(c) => toggle(o.value, c === true)} />
            <span className="flex-1">{o.label}</span>
            {o.hint && <span className="text-xs text-muted-foreground">{o.hint}</span>}
          </label>
        ))}
      </div>
    </div>
  );
}
