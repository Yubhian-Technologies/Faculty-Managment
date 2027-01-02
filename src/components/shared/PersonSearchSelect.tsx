"use client";

import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";

export interface PersonOption {
  value: string;
  label: string;
  /** Shown to the right and searched too (Employee ID, department, role...). */
  hint?: string;
  disabled?: boolean;
}

// A <Select> with a search box for any list of people (faculty, mentors, staff,
// colleagues). Same value / onValueChange shape as Select. `leading` options
// ("All Faculty", "No mentor") stay at the top and are always shown.
export function PersonSearchSelect({
  options, leading = [], value, onValueChange, placeholder = "Select", disabled, className, selectedLabel, id,
}: {
  /** Lets a <Label htmlFor> name the control. */
  id?: string;
  options: PersonOption[];
  leading?: PersonOption[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Shown when the picked value is not in the list (a person no longer offered). */
  selectedLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const picked = [...leading, ...options].find((o) => o.value === value);
  const text = picked?.label ?? (value ? selectedLabel : "");
  const q = search.trim().toLowerCase();
  const visible = q ? options.filter((o) => o.label.toLowerCase().includes(q) || (o.hint ?? "").toLowerCase().includes(q)) : options;
  const pick = (v: string) => { onValueChange(v); setOpen(false); setSearch(""); };

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSearch(""); }}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} disabled={disabled} className={cn("w-full justify-between font-normal", className)}>
          <span title={text || undefined} className={cn("min-w-0 truncate", !text && "text-muted-foreground")}>{text || placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] min-w-72 max-w-[calc(100vw-2rem)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search by name…" value={search} onValueChange={setSearch} autoFocus />
          <CommandList className="max-h-64">
            {leading.map((o) => (
              <CommandItem key={`lead-${o.value}`} value={`lead-${o.value}`} onSelect={() => pick(o.value)}>
                <Check className={cn("mr-2 h-4 w-4 shrink-0", o.value === value ? "opacity-100" : "opacity-0")} />
                <span className="flex-1 truncate">{o.label}</span>
              </CommandItem>
            ))}
            <CommandEmpty>{options.length === 0 ? "No one available." : "No match."}</CommandEmpty>
            {visible.map((o) => (
              <CommandItem key={o.value} value={o.value} disabled={o.disabled} onSelect={() => pick(o.value)}>
                <Check className={cn("mr-2 h-4 w-4 shrink-0", o.value === value ? "opacity-100" : "opacity-0")} />
                {/* Name on the first line, hint under it: a long name or hint wraps inside the list, never past its edge. */}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{o.label}</span>
                  {o.hint && <span className="truncate text-xs text-muted-foreground">{o.hint}</span>}
                </span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
