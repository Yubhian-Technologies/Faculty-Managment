"use client";

import { groupSubjectRows } from "@/lib/subjects/subjectOrder";
import { SubjectBlockRow } from "@/components/shared/SubjectBlockRow";
import { Fragment, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

// Student > Mid Marks: one row per subject, a column per Mid, once the Exam Cell freezes the marks.
// A Mid with no marks for a subject shows "-".

interface Mid { midNumber: number; outOf: number; total: number | null; absent: boolean }
interface Subject { subjectId: string; code: string; name: string; type?: string; isNonTeachingLoad?: boolean; mids: Mid[] }

function MarksCell({ m }: { m?: Mid }) {
  if (!m) return <span className="text-muted-foreground">-</span>;
  if (m.absent) return <span className="font-semibold text-amber-700 dark:text-amber-300">AB</span>;
  if (m.total == null) return <span className="text-muted-foreground">-</span>;
  return <><span className="font-semibold">{m.total}</span><span className="text-xs text-muted-foreground"> / {m.outOf}</span></>;
}

export default function StudentMidMarksPage() {
  const [d, setD] = useState<Subject[] | null>(null);
  const [error, setError] = useState("");
  const [midFilter, setMidFilter] = useState("ALL");
  const [search, setSearch] = useState("");

  useEffect(() => {
    fetch("/api/college/student/me/mid-marks")
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Unable to load your Mid marks."); setD(j.subjects); })
      .catch((e: Error) => setError(e.message));
  }, []);

  const allMids = useMemo(() => [...new Set((d ?? []).flatMap((s) => s.mids.map((m) => m.midNumber)))].sort((a, b) => a - b), [d]);
  const shownMids = midFilter === "ALL" ? allMids : allMids.filter((n) => String(n) === midFilter);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (d ?? [])
      .filter((s) => !q || s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q))
      // With a single Mid picked, leave out subjects that have no marks in it.
      .filter((s) => midFilter === "ALL" || s.mids.some((m) => String(m.midNumber) === midFilter));
  }, [d, search, midFilter]);

  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader title="Mid-Examination Marks" description="View your subject-wise mid-examination marks once they are finalised and published by the Examination Cell." />
      {error ? <p className="text-sm text-destructive">{error}</p> : !d ? <div className="h-40 animate-pulse rounded-2xl bg-muted/40" /> : d.length === 0 ? (
        <p className="text-sm text-muted-foreground">No Mid marks yet.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Filter by Mid" value={midFilter} onChange={(e) => setMidFilter(e.target.value)}
              className="h-9 rounded-md border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <option value="ALL">All Mids</option>
              {allMids.map((n) => <option key={n} value={String(n)}>Mid-{n}</option>)}
            </select>
            <Input aria-label="Search subject" placeholder="Search subject or code" value={search} onChange={(e) => setSearch(e.target.value)} className="h-9 w-full sm:w-64" />
            <span className="text-xs text-muted-foreground sm:ml-auto" role="status">{rows.length} of {d.length} subject{d.length === 1 ? "" : "s"}</span>
          </div>
          <Card className="rounded-2xl"><CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2 font-medium">S.No</th>
                  <th className="px-3 py-2 font-medium">Code</th>
                  <th className="px-3 py-2 font-medium">Subject</th>
                  {shownMids.map((n) => <th key={n} className="px-3 py-2 text-center font-medium">Mid-{n}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={3 + shownMids.length} className="px-3 py-6 text-center text-muted-foreground">No subjects match these filters.</td></tr>}
                {groupSubjectRows(rows, (s) => s).map((block) => (
                  <Fragment key={block.label}>
                    <SubjectBlockRow label={block.label} colSpan={3 + shownMids.length} />
                    {block.rows.map((s, i) => (
                      <tr key={s.subjectId} className="border-b last:border-0">
                        <td className="px-3 py-2 tabular-nums">{i + 1}</td>
                        <td className="px-3 py-2 font-mono text-xs">{s.code}</td>
                        <td className="px-3 py-2">{s.name}</td>
                        {shownMids.map((n) => <td key={n} className="px-3 py-2 text-center tabular-nums"><MarksCell m={s.mids.find((m) => m.midNumber === n)} /></td>)}
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </CardContent></Card>
          <p className="text-xs text-muted-foreground">&quot;-&quot; = no marks for that Mid. AB = absent.</p>
        </>
      )}
    </div>
  );
}
