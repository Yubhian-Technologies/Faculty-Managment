"use client";

import { FilterSelect } from "@/components/faculty/FacultyListFilters";
import { Input } from "@/components/ui/input";

// The same filters on Mark a Day, Upload a Month and Summary, worked out from the people already loaded.

export interface FilterablePerson {
  employeeId: string; name: string; department: string; groupLabel: string;
  staffType: string; category: string; designation: string;
}

export type StaffFilters = Partial<Record<"staffType" | "groupLabel" | "department" | "category" | "designation" | "search", string>>;

const PICKERS = [
  ["staffType", "Staff Type", "All Staff Types"],
  ["groupLabel", "Staff Group", "All Staff Groups"],
  ["department", "Department / Unit", "All Departments / Units"],
  ["category", "Category", "All Categories"],
  ["designation", "Designation", "All Designations"],
] as const;

export function filterStaff<T extends FilterablePerson>(people: T[], filters: StaffFilters): T[] {
  const term = (filters.search ?? "").trim().toLowerCase();
  return people.filter((p) =>
    PICKERS.every(([key]) => !filters[key] || p[key] === filters[key])
    && (!term || `${p.name} ${p.employeeId}`.toLowerCase().includes(term)));
}

export function StaffFilterRow({ people, filters, onChange }: { people: FilterablePerson[]; filters: StaffFilters; onChange: (f: StaffFilters) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input aria-label="Search by name or Employee ID" className="w-64" placeholder="Name or Employee ID" value={filters.search ?? ""} onChange={(e) => onChange({ ...filters, search: e.target.value })} />
      {PICKERS.map(([key, label, allLabel]) => (
        <FilterSelect
          key={key}
          label={label}
          allLabel={allLabel}
          value={filters[key] ?? ""}
          options={[...new Set(people.map((p) => p[key]).filter(Boolean))].sort().map((v) => ({ key: v, label: v }))}
          onChange={(v) => onChange({ ...filters, [key]: v })}
        />
      ))}
    </div>
  );
}
