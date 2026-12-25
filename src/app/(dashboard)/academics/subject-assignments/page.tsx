"use client";

import { useCategoryLabels } from "@/hooks/useCategoryLabels";
import { groupSubjectRows } from "@/lib/subjects/subjectOrder";
import { Fragment, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { semLabel } from "@/lib/academic/format";

interface Row { subjectId: string; code: string; name: string; category: string; customCategory?: string; assignedCount: number; type?: string; isNonTeachingLoad?: boolean; assignedTo: { department: string; year: number; semester: number }[] }

// Reached by URL only (no menu entry): /academics/subject-assignments
export default function SubjectAssignmentsPage() {
  const categoryName = useCategoryLabels();
  const [regulations, setRegulations] = useState<string[]>([]);
  const [regulation, setRegulation] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/college/academics/subject-assignments").then((r) => r.json()).then((d) => setRegulations(d.regulations ?? [])).catch(() => setError("Unable to load regulations."));
  }, []);

  useEffect(() => {
    if (!regulation) return;
    setLoading(true); setError("");
    fetch(`/api/college/academics/subject-assignments?regulation=${encodeURIComponent(regulation)}`)
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setRows(d.subjects ?? []); })
      .catch((e) => setError(e.message || "Unable to load subjects."))
      .finally(() => setLoading(false));
  }, [regulation]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? rows.filter((r) => r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q)) : rows;
  }, [rows, search]);

  return (
    <div className="space-y-6">
      <PageHeader className="mb-0" title="Subject Assignments" description="Where each subject of a regulation is taught, by department, year and semester." />
      <FilterBar loading={loading} count={regulation ? `${shown.length} ${shown.length === 1 ? "subject" : "subjects"}` : "Select a regulation to list its subjects."}>
        <FilterField label="Regulation">
          <Select value={regulation} onValueChange={setRegulation}>
            <SelectTrigger className="w-full bg-background" aria-label="Regulation"><SelectValue placeholder="Select a regulation" /></SelectTrigger>
            <SelectContent>{regulations.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
          </Select>
        </FilterField>
        <FilterField label="Search" className="sm:w-72">
          <Input className="bg-background" placeholder="Subject name or code" aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </FilterField>
      </FilterBar>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      {loading && (
        <Card className="space-y-3 p-4" aria-busy="true">
          {[0, 1, 2].map((i) => <div key={i} className="h-8 animate-shimmer rounded-md" />)}
        </Card>
      )}
      {regulation && !loading && (
        <Card><CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground"><tr>
              <th className="p-3">Subject Name</th><th className="p-3">Code</th><th className="p-3">Category</th><th className="p-3 text-right">Assigned</th><th className="p-3">Assigned To (Department - Year, Semester)</th>
            </tr></thead>
            <tbody>
              {groupSubjectRows(shown, (r) => r).map((block) => (
                <Fragment key={block.label}>
                  <tr>
                    <th colSpan={5} className="px-4 pt-6 pb-2 text-left text-sm font-semibold normal-case text-foreground">{block.label}</th>
                  </tr>
                  {block.rows.map((r) => (
                    <tr key={r.subjectId} className="border-t align-top hover:bg-muted">
                      <td className="p-3 font-medium">{r.name}</td>
                      <td className="p-3 whitespace-nowrap">{r.code}</td>
                      <td className="p-3">{categoryName(r.category, r.customCategory)}</td>
                      <td className="p-3 text-right tabular-nums">{r.assignedCount}</td>
                      <td className="p-3"><ul className="space-y-0.5">{r.assignedTo.map((a, i) => <li key={i}>{a.department} - Year {a.year}, Semester {semLabel(a.semester, a.year)}</li>)}</ul></td>
                    </tr>
                  ))}
                </Fragment>
              ))}
              {!shown.length && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">No subjects found.</td></tr>}
            </tbody>
          </table>
        </CardContent></Card>
      )}
    </div>
  );
}
