"use client";

import { CalendarDays, List, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// The search and filter bar above the events, the same on the staff and the student page: a search box, two filters and the
// List | Calendar switch. Selects cannot hold an empty value, so "all" is a marker mapped back to "".

const ALL = "__ALL__";
export type EventView = "list" | "calendar";

export interface FilterOption { value: string; label: string }

export function EventToolbar({ q, onQ, filters, view, onView }: {
  q: string; onQ: (v: string) => void;
  filters: { label: string; value: string; onChange: (v: string) => void; allLabel: string; options: FilterOption[] }[];
  view: EventView; onView: (v: EventView) => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-muted p-3 lg:flex-row lg:items-center">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Search events" className="h-10 bg-background pl-9" placeholder="Search events by title, description or venue" value={q} onChange={(e) => onQ(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {filters.map((f) => (
          <Select key={f.label} value={f.value || ALL} onValueChange={(v) => f.onChange(v === ALL ? "" : v)}>
            <SelectTrigger aria-label={f.label} className="h-10 w-full bg-background sm:w-44"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>{f.allLabel}</SelectItem>{f.options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
          </Select>
        ))}
        <div className="inline-flex rounded-md border bg-background p-0.5" role="group" aria-label="View">
          {([["list", "List", List], ["calendar", "Calendar", CalendarDays]] as const).map(([k, label, Ico]) => (
            <button key={k} type="button" aria-pressed={view === k} onClick={() => onView(k)}
              className={`inline-flex h-9 items-center gap-2 rounded px-3 text-sm font-medium transition-colors ${view === k ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"}`}><Ico className="size-4" />{label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
