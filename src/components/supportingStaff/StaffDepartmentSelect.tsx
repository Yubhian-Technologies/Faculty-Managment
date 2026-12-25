"use client";

import { useEffect, useState } from "react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useActiveDepartments } from "@/hooks/useActiveDepartments";
import { allOfficeUnits } from "@/lib/attendance/officeUnits";

// The Department list when a supporting staff member is added or edited: "no department" (centrally managed), the
// college's OFFICE UNITS (Exam Cell, IQAC ... - Settings > Office Units), and the academic departments. A person's unit is
// saved exactly as a department name is, so everything that reads `department` keeps working.
export function StaffDepartmentSelect({ value, onChange, id }: { value: string; onChange: (v: string) => void; id?: string }) {
  const departments = useActiveDepartments();
  const [units, setUnits] = useState<string[]>([]);

  useEffect(() => {
    let live = true;
    fetch("/api/college/settings/office-units")
      .then((r) => (r.ok ? (r.json() as Promise<{ units?: string[] }>) : null))
      .then((d) => { if (live && d) setUnits(allOfficeUnits(d.units ?? [])); })
      .catch(() => { /* the department list still works without the units */ });
    return () => { live = false; };
  }, []);

  // A value that is neither listed (an old, inactive department) is kept visible rather than silently blanked.
  const known = new Set([...units, ...departments.map((d) => d.name)]);
  const orphan = value && !known.has(value) ? value : "";

  return (
    <Select value={value || "__none__"} onValueChange={(v) => onChange(v === "__none__" ? "" : v)}>
      <SelectTrigger id={id}><SelectValue placeholder="Centrally managed (no department)" /></SelectTrigger>
      <SelectContent>
        <SelectItem value="__none__">Centrally managed (no department)</SelectItem>
        {units.length > 0 && (
          <SelectGroup>
            <SelectLabel>Office units</SelectLabel>
            {units.map((u) => <SelectItem key={`unit-${u}`} value={u}>{u}</SelectItem>)}
          </SelectGroup>
        )}
        <SelectGroup>
          <SelectLabel>Departments</SelectLabel>
          {orphan && <SelectItem value={orphan}>{orphan}</SelectItem>}
          {departments.map((d) => <SelectItem key={d.id} value={d.name}>{d.name}</SelectItem>)}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
