"use client";

import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { semLabel } from "@/lib/academic/format";

interface Row { subjectId: string; code: string; name: string; category: string; assignedCount: number; assignedTo: { department: string; year: number; semester: number }[] }

// Reached by URL only (no menu entry): /academics/subject-assignments
export default function SubjectAssignmentsPage() {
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
    <div className="max-w-6xl space-y-4">
      <PageHeader title="Subject Assignments" description="Each subject of a regulation and the departments, years and semesters it is assigned to." />
      <div className="flex flex-wrap gap-3">
        <Select value={regulation} onValueChange={setRegulation}>
          <SelectTrigger className="w-40"><SelectValue placeholder="Regulation" /></SelectTrigger>
          <SelectContent>{regulations.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
        </Select>
        <Input className="w-64" placeholder="Search name or code" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {loading && <p className="text-sm text-muted-foreground">Loading...</p>}
      {regulation && !loading && (
        <Card><CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left"><tr>
              <th className="p-3">Subject Name</th><th className="p-3">Code</th><th className="p-3">Category</th><th className="p-3 text-right">Assigned</th><th className="p-3">Assigned To (Department - Year, Semester)</th>
            </tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.subjectId} className="border-t align-top">
                  <td className="p-3 font-medium">{r.name}</td>
                  <td className="p-3 whitespace-nowrap">{r.code}</td>
                  <td className="p-3">{r.category}</td>
                  <td className="p-3 text-right">{r.assignedCount}</td>
                  <td className="p-3"><ul className="space-y-0.5">{r.assignedTo.map((a, i) => <li key={i}>{a.department} - Year {a.year}, Semester {semLabel(a.semester, a.year)}</li>)}</ul></td>
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">No subjects found.</td></tr>}
            </tbody>
          </table>
        </CardContent></Card>
      )}
    </div>
  );
}
