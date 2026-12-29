"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FILTER_NAMES } from "@/lib/research/a11yNames";

// The filters every R&D review list shares, in the order a reviewer narrows by:
// Department, then Faculty Name, then whatever else suits that module.
//
// One hook rather than eleven copies. The page hands over its rows and gets back
// the rows that match plus the bar to draw; the tabs, tables and Approve /
// Reject code stay the page's own.

const ALL = "__all__";
const NO_DEPARTMENT = "__none__";

export interface ExtraFilter<T> {
  id: string;
  label: string;
  /** The row's value for this filter; blank rows are never offered as a choice. */
  value: (row: T) => string | undefined | null;
}

type Owned = { uid?: string; ownerName?: string };

export function useResearchFilters<T extends Owned>(rows: T[], extra: ExtraFilter<T>[] = []) {
  const [department, setDepartment] = useState(ALL);
  const [name, setName] = useState("");
  const [extras, setExtras] = useState<Record<string, string>>({});

  const { data: departmentOf = {} } = useQuery({
    queryKey: ["research-owner-departments"],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const res = await fetch("/api/college/research-owner-departments");
      if (!res.ok) return {} as Record<string, string>;
      const data = await res.json() as { departments?: Record<string, string> };
      return data.departments ?? {};
    },
  });


  const departments = useMemo(
    () => [...new Set(rows.map((r) => (r.uid ? departmentOf[r.uid] : undefined)).filter((d): d is string => !!d))]
      .sort((a, b) => a.localeCompare(b)),
    [rows, departmentOf],
  );
  const hasUnplaced = useMemo(() => rows.some((r) => !r.uid || !departmentOf[r.uid]), [rows, departmentOf]);

  const extraOptions = useMemo(
    () => extra.map((f) => ({
      ...f,
      options: [...new Set(rows.map((r) => f.value(r)).filter((v): v is string => !!v && !!String(v).trim()).map(String))]
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    })),
    [rows, extra],
  );

  const filtered = useMemo(() => {
    const q = name.trim().toLowerCase();
    return rows.filter((r) => {
      if (department !== ALL) {
        const d = r.uid ? departmentOf[r.uid] : undefined;
        if (department === NO_DEPARTMENT ? !!d : d !== department) return false;
      }
      if (q && !(r.ownerName ?? "").toLowerCase().includes(q)) return false;
      for (const f of extra) {
        const chosen = extras[f.id];
        if (chosen && chosen !== ALL && String(f.value(r) ?? "") !== chosen) return false;
      }
      return true;
    });
  }, [rows, department, name, extras, extra, departmentOf]);

  const active = department !== ALL || !!name.trim() || Object.values(extras).some((v) => v && v !== ALL);

  const bar = (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-muted/20 p-3">
      <div className="w-full sm:w-56 space-y-1">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Department</p>
        <Select value={department} onValueChange={setDepartment}>
          <SelectTrigger aria-label={FILTER_NAMES.department}><SelectValue placeholder="All Departments" /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All Departments</SelectItem>
            {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            {hasUnplaced && <SelectItem value={NO_DEPARTMENT}>No Department</SelectItem>}
          </SelectContent>
        </Select>
      </div>
      <div className="w-full sm:w-56 space-y-1">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Faculty Name</p>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Search by name..." aria-label={FILTER_NAMES.name} />
      </div>
      {extraOptions.map((f) => (
        <div key={f.id} className="w-full sm:w-44 space-y-1">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{f.label}</p>
          <Select value={extras[f.id] ?? ALL} onValueChange={(v) => setExtras((prev) => ({ ...prev, [f.id]: v }))}>
            <SelectTrigger aria-label={FILTER_NAMES.extra(f.label)}><SelectValue placeholder={`All ${f.label}`} /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{`All ${f.label}`}</SelectItem>
              {f.options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      ))}
      {active && (
        <Button
          variant="ghost" size="sm"
          onClick={() => { setDepartment(ALL); setName(""); setExtras({}); }}
        >
          <X className="h-4 w-4 mr-1" />Clear
        </Button>
      )}
    </div>
  );

  return { filtered, bar };
}
