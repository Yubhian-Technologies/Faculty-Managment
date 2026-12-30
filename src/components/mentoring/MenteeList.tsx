"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { yearOrdinalLabel } from "@/lib/college/academicYears";
import type { MenteeSummary } from "@/types/mentoring";

const ALL = "all";
const NO_SECTION = "__none__";

/**
 * A linked list of students - each row opens `${basePath}/${studentId}` - with Search (name / Regd. No) and
 * Branch / Year / Section filters, worked out in the browser from the list itself (a mentor's mentees are few).
 */
export function MenteeList({ students, basePath, empty }: { students: MenteeSummary[]; basePath: string; empty: string }) {
  const [search, setSearch] = useState("");
  const [branch, setBranch] = useState(ALL);
  const [year, setYear] = useState(ALL);
  const [section, setSection] = useState(ALL);

  const branches = useMemo(() => [...new Set(students.map((s) => s.department).filter(Boolean))].sort(), [students]);
  const years = useMemo(() => [...new Set(students.map((s) => Number(s.year)).filter((y) => y > 0))].sort((a, b) => a - b), [students]);
  // Sections follow the picked Branch / Year, so only real combinations are offered.
  const sections = useMemo(() => [...new Set(students
    .filter((s) => (branch === ALL || s.department === branch) && (year === ALL || Number(s.year) === Number(year)))
    .map((s) => s.section).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [students, branch, year]);
  const hasUnsectioned = students.some((s) => !s.section);

  const q = search.trim().toLowerCase();
  const shown = students.filter((s) =>
    (branch === ALL || s.department === branch)
    && (year === ALL || Number(s.year) === Number(year))
    && (section === ALL || (section === NO_SECTION ? !s.section : s.section === section))
    && (!q || s.name.toLowerCase().includes(q) || String(s.rollNumber ?? "").toLowerCase().includes(q)));
  const filtered = !!q || branch !== ALL || year !== ALL || section !== ALL;

  if (students.length === 0) {
    return <p className="text-sm text-muted-foreground py-6">{empty}</p>;
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative flex-1 sm:min-w-56">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or Regd. No" className="pl-9" aria-label="Search counselees" />
        </div>
        {branches.length > 1 && (
          <Select value={branch} onValueChange={(v) => { setBranch(v); setSection(ALL); }}>
            <SelectTrigger className="sm:w-48" aria-label="Branch"><SelectValue placeholder="All branches" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All branches</SelectItem>
              {branches.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        {years.length > 1 && (
          <Select value={year} onValueChange={(v) => { setYear(v); setSection(ALL); }}>
            <SelectTrigger className="sm:w-36" aria-label="Year"><SelectValue placeholder="All years" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All years</SelectItem>
              {years.map((y) => <SelectItem key={y} value={String(y)}>{yearOrdinalLabel(y)}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        {(sections.length > 1 || (sections.length > 0 && hasUnsectioned)) && (
          <Select value={section} onValueChange={setSection}>
            <SelectTrigger className="sm:w-36" aria-label="Section"><SelectValue placeholder="All sections" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All sections</SelectItem>
              {sections.map((s) => <SelectItem key={s} value={s}>Section {s}</SelectItem>)}
              {hasUnsectioned && <SelectItem value={NO_SECTION}>No section</SelectItem>}
            </SelectContent>
          </Select>
        )}
        {filtered && (
          <Button variant="ghost" size="sm" onClick={() => { setSearch(""); setBranch(ALL); setYear(ALL); setSection(ALL); }}>Clear Filters</Button>
        )}
        <span className="text-xs text-muted-foreground sm:ml-auto">
          {filtered ? `${shown.length} of ${students.length} students` : `${students.length} student${students.length === 1 ? "" : "s"}`}
        </span>
      </div>

      <Card>
        <CardContent className="pt-2 overflow-x-auto">
          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">No students match these filters.</p>
          ) : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted-foreground border-b">
                <th className="py-2 pr-3 font-medium">Regd. No</th>
                <th className="py-2 pr-3 font-medium">Name</th>
                <th className="py-2 pr-3 font-medium">Branch</th>
                <th className="py-2 pr-3 font-medium">Year</th>
                <th className="py-2 pr-3 font-medium">Section</th>
                <th className="py-2 text-right font-medium">Overall Attendance</th>
              </tr></thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.id} className="border-b last:border-0 hover:bg-muted/40">
                    <td className="py-2 pr-3 tabular-nums">{s.rollNumber || "—"}</td>
                    <td className="py-2 pr-3">
                      <Link href={`${basePath}/${s.id}`} className="font-medium text-primary hover:underline">{s.name}</Link>
                    </td>
                    <td className="py-2 pr-3">{s.department}</td>
                    <td className="py-2 pr-3">{s.year}</td>
                    <td className="py-2 pr-3">{s.section || "—"}</td>
                    <td className={`py-2 text-right tabular-nums ${s.attendancePercent != null && s.attendancePercent < 75 ? "font-medium text-destructive" : ""}`}>{s.attendancePercent != null ? `${s.attendancePercent}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
