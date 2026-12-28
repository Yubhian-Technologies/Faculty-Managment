"use client";

import { useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { EventLocation } from "@/lib/studentPermissions/types";
import { loadGuides } from "./api";

// Two fields shared by the request form and the edit dialog: where the event is held, and the optional faculty guide.

export const EVENT_LOCATION_LABELS: Record<EventLocation, string> = { INTERNAL: "Internal", EXTERNAL: "External" };

const OPTIONS: { value: EventLocation; hint: string }[] = [
  { value: "INTERNAL", hint: "Inside the college" },
  { value: "EXTERNAL", hint: "Outside the college" },
];

export function EventLocationChoice({ value, onChange, disabled, required }: { value: EventLocation | ""; onChange: (v: EventLocation) => void; disabled?: boolean; required?: boolean }) {
  return (
    <fieldset className="space-y-1.5" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium">
        Event Location
        {required && <span className="ml-0.5 text-destructive" aria-hidden>*</span>}
      </legend>
      <div className="grid grid-cols-2 gap-2">
        {OPTIONS.map((o) => (
          // Native radios, hidden but focusable: arrow keys move between the two.
          <label
            key={o.value}
            className={`flex min-h-14 flex-col items-start justify-center rounded-lg border-2 px-4 py-2 transition-colors focus-within:ring-2 focus-within:ring-ring ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"} ${
              value === o.value ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-muted/50"
            }`}
          >
            <input type="radio" name="event-location" className="sr-only" checked={value === o.value} onChange={() => onChange(o.value)} />
            <span className="text-sm font-semibold">{EVENT_LOCATION_LABELS[o.value]}</span>
            <span className="text-xs text-muted-foreground">{o.hint}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export interface GuideChoice { uid: string; name: string }

export function GuidePicker({ value, onChange, ownDepartment }: { value: GuideChoice | null; onChange: (v: GuideChoice | null) => void; ownDepartment?: string }) {
  const [open, setOpen] = useState(false);
  // Loaded the first time the list is opened: most requests have no guide.
  const { data, isLoading, isError } = useQuery({ queryKey: ["student-permission-guides"], queryFn: loadGuides, enabled: open, staleTime: 5 * 60_000 });
  const all = data ?? [];
  const mine = ownDepartment ? all.filter((f) => f.department === ownDepartment) : [];
  const groups = mine.length
    ? [{ heading: "Your Department", people: mine }, { heading: "Other Departments", people: all.filter((f) => f.department !== ownDepartment) }]
    : [{ heading: "Faculty", people: all }];

  return (
    <div className="space-y-1.5">
      <Label htmlFor="pm-guide">
        Faculty Guide <span className="font-normal text-muted-foreground">(optional)</span>
      </Label>
      <div className="flex gap-2">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button id="pm-guide" type="button" variant="outline" role="combobox" aria-expanded={open} className="min-h-11 min-w-0 flex-1 justify-between font-normal sm:min-h-9">
              <span className={`truncate ${value ? "" : "text-muted-foreground"}`}>{value?.name ?? "Search by name"}</span>
              <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden />
            </Button>
          </PopoverTrigger>
          {/* Not portalled, so the list stays scrollable inside the edit dialog. */}
          <PopoverContent portal={false} align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64">
            <Command>
              <CommandInput placeholder="Type a name or department" />
              <CommandList>
                <CommandEmpty>{isLoading ? "Loading faculty…" : isError ? "Unable to load the faculty list. Close and try again." : "No faculty found."}</CommandEmpty>
                {groups.filter((g) => g.people.length > 0).map((g) => (
                  <CommandGroup key={g.heading} heading={g.heading}>
                    {g.people.map((f) => (
                      <CommandItem
                        key={f.uid}
                        value={`${f.name} ${f.department} ${f.uid}`}
                        className="min-h-11 cursor-pointer gap-2 sm:min-h-9"
                        onSelect={() => { onChange({ uid: f.uid, name: f.name }); setOpen(false); }}
                      >
                        <Check className={`h-4 w-4 shrink-0 ${value?.uid === f.uid ? "" : "opacity-0"}`} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{f.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{f.department}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                ))}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {value && (
          <Button type="button" variant="outline" size="icon" className="h-11 w-11 shrink-0 sm:h-9 sm:w-9" aria-label={`Remove faculty guide ${value.name}`} onClick={() => onChange(null)}>
            <X className="h-4 w-4" aria-hidden />
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">They are informed and can view the request. They do not approve it.</p>
    </div>
  );
}
