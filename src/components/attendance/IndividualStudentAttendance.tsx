"use client";

import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { PageHeader } from "@/components/shared/PageHeader";
import { StudentAttendanceHistoryReport } from "@/components/attendance/StudentAttendanceHistoryReport";

// Student Attendance > Individual Student (HOD, Principal / VP, College Office): find one student by Regd. No or name
// and open their attendance report - Monthly / Period / Semester / Till now, subject-wise held / attended / %, Excel
// and PDF (StudentAttendanceHistoryReport). The search is the Students list's own (/api/college/students, paged), so
// an HOD finds only students of their own departments, and the report API (student-attendance-history) checks again.

interface Found { id: string; name: string; rollNumber?: string; department?: string; year?: number; section?: string }

export function IndividualStudentAttendance() {
  // The box holds a draft; Load (or Enter) searches with it.
  const [draft, setDraft] = useState("");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Found[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<Found | null>(null);
  const seq = useRef(0);

  // Searches the loaded term; 2 characters at least.
  useEffect(() => {
    const term = q.trim();
    const n = ++seq.current;
    if (term.length < 2) return;
    const t = setTimeout(() => {
      setSearching(true);
      fetch(`/api/college/students?${new URLSearchParams({ page: "1", pageSize: "20", search: term.toLowerCase() })}`)
        .then((r) => r.json() as Promise<{ students?: Found[] }>)
        .then((d) => { if (n === seq.current) setResults(d.students ?? []); })
        .catch(() => { if (n === seq.current) setResults([]); })
        .finally(() => { if (n === seq.current) setSearching(false); });
    }, 0);
    return () => clearTimeout(t);
  }, [q]);

  const load = () => { if (draft.trim().length >= 2) { setResults(null); setQ(draft); } };
  const reset = () => { setDraft(""); setQ(""); setResults(null); };

  if (picked) {
    return <StudentAttendanceHistoryReport key={picked.id} studentId={picked.id} studentName={picked.name} onBack={() => setPicked(null)} />;
  }

  const term = q.trim();
  return (
    <div className="space-y-4">
      <PageHeader title="Individual Student" description="Select the student by Regd. No. or name and see subject-wise attendance by month, custom period, semester, or till date. Export the report to Excel or PDF." />
      <FilterBar
        loading={searching && !results}
        actions={(
          <>
            {(draft || q) && <Button type="button" variant="outline" onClick={reset}><RotateCcw className="mr-2 h-4 w-4" />Reset</Button>}
            <Button type="button" onClick={load} disabled={draft.trim().length < 2}>Load</Button>
          </>
        )}
      >
        <FilterField label="Student" className="sm:w-96">
          <Input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") load(); }} placeholder="Regd. No or student name" aria-label="Search student" />
        </FilterField>
      </FilterBar>
      {term.length < 2 ? (
        <p className="text-sm text-muted-foreground">Type at least 2 characters of the Regd. No or name, then press Load.</p>
      ) : searching && !results ? (
        <div className="h-24 max-w-xl animate-pulse rounded-lg bg-muted" />
      ) : results && results.length === 0 ? (
        <p className="text-sm text-muted-foreground">No students match &quot;{term}&quot;.</p>
      ) : results ? (
        <Card className="max-w-3xl">
          <CardContent className="divide-y p-0">
            {results.map((s) => (
              <button key={s.id} type="button" onClick={() => setPicked(s)}
                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{s.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{[s.department, s.year ? `Year ${s.year}` : "", s.section ? `Section ${s.section}` : ""].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{s.rollNumber || "No Regd. No"}</span>
              </button>
            ))}
          </CardContent>
        </Card>
      ) : null}
      {searching && results && <p className="text-xs text-muted-foreground">Searching…</p>}
    </div>
  );
}
