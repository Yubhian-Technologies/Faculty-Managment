"use client";

import { internalTotal } from "@/lib/exams/midCombine";
import { useEffect, useMemo, useState } from "react";
import { ClipboardCheck, Eye, Info, Lock, Search } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SectionMidMarksReport } from "@/components/exams/SectionMidMarksReport";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { Pagination } from "@/components/shared/Pagination";
import { usePagination } from "@/hooks/usePagination";
import { formatDate } from "@/lib/utils";
import type { ExamConfiguration, InternalExamMarksBatch } from "@/types";

const ALL = "ALL";

function HodInternalBatches() {
  const [batches, setBatches] = useState<(InternalExamMarksBatch & { id: string })[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [courseFilter, setCourseFilter] = useState(ALL); // courseId
  const [yearFilter, setYearFilter] = useState(ALL);
  const [facultyFilter, setFacultyFilter] = useState(ALL); // facultyId
  const [sectionFilter, setSectionFilter] = useState(ALL); // sectionId ?? sectionName
  const [subjectFilter, setSubjectFilter] = useState(ALL); // subjectId

  // The pickers above are a DRAFT; the table below shows only what the last Load applied (everything, on arrival).
  const [applied, setApplied] = useState<{ course: string; year: string; faculty: string; section: string; subject: string } | null>(
    { course: ALL, year: ALL, faculty: ALL, section: ALL, subject: ALL }
  );

  const [selectedBatch, setSelectedBatch] = useState<(InternalExamMarksBatch & { id: string }) | null>(null);
  const [selectedConfig, setSelectedConfig] = useState<ExamConfiguration | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);

  useEffect(() => {
    void (async () => {
      setIsLoading(true);
      try {
        const res = await fetch("/api/college/internal-exam-marks?meta=1");
        if (!res.ok) throw new Error("Unable to load submitted marks");
        const json = (await res.json()) as { batches?: (InternalExamMarksBatch & { id: string })[] };
        setBatches(json.batches ?? []);
      } catch {
        toast({ variant: "destructive", title: "Unable to load submitted internal exam marks" });
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  // Cascading Course → Year → Faculty → Section → Subject, each level's
  // options scoped to every level above it and sourced entirely from the
  // already-loaded batches (which denormalize courseId/year/facultyId/
  // sectionId/subjectId at creation time — see InternalExamMarksBatch) so no
  // extra fetch is needed. Keyed by id (not display name) so two courses/
  // faculty/sections/subjects that happen to share a name never collide.
  const courseOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const b of batches) if (b.courseId) seen.set(b.courseId, b.courseName ?? b.courseId);
    return [...seen.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [batches]);

  const afterCourse = useMemo(
    () => batches.filter((b) => courseFilter === ALL || b.courseId === courseFilter),
    [batches, courseFilter]
  );
  const yearOptions = useMemo(
    () => [...new Set(afterCourse.map((b) => b.year).filter((y): y is number => y != null))].sort((a, b) => a - b),
    [afterCourse]
  );

  const afterYear = useMemo(
    () => afterCourse.filter((b) => yearFilter === ALL || b.year === Number(yearFilter)),
    [afterCourse, yearFilter]
  );
  const facultyOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const b of afterYear) if (b.facultyId) seen.set(b.facultyId, b.facultyName || b.facultyId);
    return [...seen.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [afterYear]);

  const afterFaculty = useMemo(
    () => afterYear.filter((b) => facultyFilter === ALL || b.facultyId === facultyFilter),
    [afterYear, facultyFilter]
  );
  const sectionOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const b of afterFaculty) {
      const key = b.sectionId ?? b.sectionName;
      if (key) seen.set(key, b.sectionName || key);
    }
    return [...seen.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [afterFaculty]);

  const afterSection = useMemo(
    () => afterFaculty.filter((b) => sectionFilter === ALL || (b.sectionId ?? b.sectionName) === sectionFilter),
    [afterFaculty, sectionFilter]
  );
  const subjectOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const b of afterSection) if (b.subjectId) seen.set(b.subjectId, b.subjectName || b.subjectId);
    return [...seen.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [afterSection]);

  const visibleBatches = useMemo(
    () => (applied
      ? batches.filter((b) =>
        (applied.course === ALL || b.courseId === applied.course)
        && (applied.year === ALL || b.year === Number(applied.year))
        && (applied.faculty === ALL || b.facultyId === applied.faculty)
        && (applied.section === ALL || (b.sectionId ?? b.sectionName) === applied.section)
        && (applied.subject === ALL || b.subjectId === applied.subject))
      : []),
    [batches, applied]
  );
  const filtersChanged = applied !== null
    && (applied.course !== courseFilter || applied.year !== yearFilter || applied.faculty !== facultyFilter
      || applied.section !== sectionFilter || applied.subject !== subjectFilter);
  const batchPager = usePagination(visibleBatches, 20);

  function handleCourseChange(v: string) {
    setCourseFilter(v);
    setYearFilter(ALL);
    setFacultyFilter(ALL);
    setSectionFilter(ALL);
    setSubjectFilter(ALL);
  }
  function handleYearChange(v: string) {
    setYearFilter(v);
    setFacultyFilter(ALL);
    setSectionFilter(ALL);
    setSubjectFilter(ALL);
  }
  function handleFacultyChange(v: string) {
    setFacultyFilter(v);
    setSectionFilter(ALL);
    setSubjectFilter(ALL);
  }
  function handleSectionChange(v: string) {
    setSectionFilter(v);
    setSubjectFilter(ALL);
  }

  async function openBatch(batch: InternalExamMarksBatch & { id: string }) {
    setSelectedBatch(batch);
    setSelectedConfig(null);
    setIsLoadingDetail(true);
    try {
      // The list leaves out the students' marks; this one batch brings them and its configuration.
      const res = await fetch(`/api/college/internal-exam-marks/${encodeURIComponent(batch.id)}`);
      const json = (await res.json()) as { batch?: InternalExamMarksBatch & { id: string }; configuration?: ExamConfiguration | null; error?: string };
      if (!res.ok || !json.batch || !json.configuration) throw new Error(json.error ?? "Exam configuration not found");
      setSelectedBatch(json.batch);
      setSelectedConfig(json.configuration);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to load marks breakdown" });
      setSelectedBatch(null);
    } finally {
      setIsLoadingDetail(false);
    }
  }

  const activeComponents = useMemo(
    () => (selectedConfig ? [...selectedConfig.components].filter((c) => c.isActive).sort((a, b) => a.order - b.order) : []),
    [selectedConfig]
  );

  // Added up, or Best x 0.8 + Least x 0.2 of the two Mid components when the Exam Cell chose that (midCombine.ts).
  function entryTotal(entry: InternalExamMarksBatch["entries"][number]): number {
    return internalTotal(activeComponents, selectedConfig?.midCombine, (c) => entry.componentMarks[c.id]) ?? 0;
  }

  if (selectedBatch) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={`${selectedBatch.subjectName} — ${selectedBatch.sectionName}`}
          description="Submitted internal examination marks (read only)."
          actions={
            <Button variant="outline" onClick={() => { setSelectedBatch(null); setSelectedConfig(null); }}>
              Back to list
            </Button>
          }
        />

        {isLoadingDetail || !selectedConfig ? (
          <div className="h-64 rounded-lg border bg-muted/30 animate-pulse" />
        ) : (
          <>
            <div className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Info className="h-4 w-4 shrink-0" />
                <span>
                  Faculty: <strong>{selectedBatch.facultyName}</strong>
                  <span className="mx-2 text-blue-300">|</span>
                  Total Students: <strong>{selectedBatch.totalStudents}</strong>
                  <span className="mx-2 text-blue-300">|</span>
                  Internal Max: <strong>{selectedConfig.internalMaxMarks}</strong>
                  <span className="mx-2 text-blue-300">|</span>
                  Submitted: <strong>{selectedBatch.submittedAt ? formatDate(selectedBatch.submittedAt) : "—"}</strong>
                </span>
              </div>
              <span className="flex items-center gap-1.5 font-medium text-emerald-700">
                <Lock className="h-4 w-4" /> Submitted (View-only)
              </span>
            </div>

            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">S.No</th>
                      <th className="px-4 py-3">Regd. No.</th>
                      <th className="px-4 py-3">Student Name</th>
                      {activeComponents.map((c) => (
                        <th key={c.id} className="px-4 py-3">{c.name} (Max {c.maxMarks})</th>
                      ))}
                      <th className="px-4 py-3">Total (Out of {selectedConfig.internalMaxMarks})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {selectedBatch.entries.map((entry, i) => (
                      <tr key={entry.studentId}>
                        <td className="px-4 py-2.5 text-muted-foreground">{i + 1}</td>
                        <td className="px-4 py-2.5">{entry.rollNumber}</td>
                        <td className="px-4 py-2.5 font-medium text-foreground">{entry.name}</td>
                        {activeComponents.map((c) => (
                          <td key={c.id} className="px-4 py-2.5">{entry.componentMarks[c.id] ?? "—"}</td>
                        ))}
                        <td className="px-4 py-2.5 font-semibold text-foreground">{entryTotal(entry)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Internal Examination Marks"
        description="View the internal examination marks submitted by your department. This section is only for viewing."
      />

      {isLoading ? (
        <div className="h-40 rounded-lg border bg-muted/30 animate-pulse" />
      ) : batches.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            No internal exam marks have been submitted yet for your department.
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardContent className="pt-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <div className="space-y-2">
                  <Label>Course</Label>
                  <Select value={courseFilter} onValueChange={handleCourseChange}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>All Courses</SelectItem>
                      {courseOptions.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Year</Label>
                  <Select value={yearFilter} onValueChange={handleYearChange} disabled={courseFilter === ALL}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>All Years</SelectItem>
                      {yearOptions.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Faculty</Label>
                  <PersonSearchSelect value={facultyFilter} onValueChange={handleFacultyChange} disabled={yearFilter === ALL}
                    leading={[{ value: ALL, label: "All Faculty" }]} options={facultyOptions.map((f) => ({ value: f.id, label: f.name }))} />
                </div>
                <div className="space-y-2">
                  <Label>Section</Label>
                  <Select value={sectionFilter} onValueChange={handleSectionChange} disabled={facultyFilter === ALL}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>All Sections</SelectItem>
                      {sectionOptions.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Subject</Label>
                  <Select value={subjectFilter} onValueChange={setSubjectFilter} disabled={sectionFilter === ALL}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>All Subjects</SelectItem>
                      {subjectOptions.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2 flex flex-col justify-end">
                  <Button
                    onClick={() => { setApplied({ course: courseFilter, year: yearFilter, faculty: facultyFilter, section: sectionFilter, subject: subjectFilter }); batchPager.setPage(1); }}
                  >
                    <Search className="h-4 w-4 mr-2" />{filtersChanged ? "Apply filters" : applied ? "Reload" : "Load"}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {!applied ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              Pick a course, year, faculty, section and subject (or leave them on All), then press Load.
            </div>
          ) : (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Faculty</th>
                    <th className="px-4 py-3">Section</th>
                    <th className="px-4 py-3">Year</th>
                    <th className="px-4 py-3">Subject</th>
                    <th className="px-4 py-3">Students</th>
                    <th className="px-4 py-3">Submitted</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {batchPager.pageItems.map((b) => (
                    <tr key={b.id}>
                      <td className="px-4 py-2.5 font-medium text-foreground">{b.facultyName}</td>
                      <td className="px-4 py-2.5">{b.sectionName}</td>
                      <td className="px-4 py-2.5">{b.year ?? "—"}</td>
                      <td className="px-4 py-2.5">{b.subjectName} <span className="text-muted-foreground">({b.subjectCode})</span></td>
                      <td className="px-4 py-2.5">{b.totalStudents}</td>
                      <td className="px-4 py-2.5">{b.submittedAt ? formatDate(b.submittedAt) : "—"}</td>
                      <td className="px-4 py-2.5 text-right">
                        <Button variant="ghost" size="sm" onClick={() => void openBatch(b)}>
                          <Eye className="h-3.5 w-3.5" /> View
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {visibleBatches.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-sm text-muted-foreground">
                        <ClipboardCheck className="mx-auto mb-2 h-6 w-6 text-muted-foreground" />
                        No submitted marks match the selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {visibleBatches.length > 0 && (
              <div className="border-t p-3">
                <Pagination
                  page={batchPager.page}
                  pageSize={batchPager.pageSize}
                  total={batchPager.total}
                  onPageChange={batchPager.setPage}
                  onPageSizeChange={batchPager.setPageSize}
                />
              </div>
            )}
          </Card>
          )}
        </>
      )}
    </div>
  );
}

/** Two views: the section's FROZEN Mid marks (a column per subject, Excel / PDF) and the internal marks batches. */
function MarksTabs({ tab, setTab }: { tab: "mid" | "internal"; setTab: (t: "mid" | "internal") => void }) {
  return (
    <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-sm" role="tablist" aria-label="Marks">
      {([["mid", "Mid Marks"], ["internal", "Internal Marks"]] as const).map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
          className={`rounded-md px-4 py-1.5 font-medium ${tab === k ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>{l}</button>
      ))}
    </div>
  );
}

export default function HodInternalExamPage() {
  const [tab, setTab] = useState<"mid" | "internal">("mid");
  return (
    <div className="space-y-4">
      <MarksTabs tab={tab} setTab={setTab} />
      {tab === "mid" ? (
        <div className="space-y-5">
          <PageHeader title="Mid Marks" description="Once the Exam Cell freezes the mid marks, those of your department's sections can be downloaded in the college template in either PDF or Excel format." />
          <SectionMidMarksReport />
        </div>
      ) : <HodInternalBatches />}
    </div>
  );
}
