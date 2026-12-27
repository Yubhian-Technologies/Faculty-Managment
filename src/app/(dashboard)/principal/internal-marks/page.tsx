"use client";

import { internalTotal } from "@/lib/exams/midCombine";
import { useCollegeViewOnly } from "@/hooks/useCollegeViewOnly";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { useCallback, useEffect, useMemo, useState } from "react";
import { sectionMatchesPick } from "@/lib/departments/sectionDepartmentPick";
import { AlertTriangle, Eye, Pencil, RefreshCw, Search, Users, CheckCircle2, Clock, BarChart3 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SectionMidMarksReport } from "@/components/exams/SectionMidMarksReport";
import Link from "next/link";
import { useAuthStore } from "@/store/authStore";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { formatDateTime } from "@/lib/utils";
import { resolveDepartmentCourseScope } from "@/lib/college/academicStructure";
import type { Course, Department, ExamConfiguration, InternalExamMarksBatch, Section, SubjectSemesterAssignment } from "@/types";

type Batch = InternalExamMarksBatch & { courseId?: string; courseName?: string };
type Entry = InternalExamMarksBatch["entries"][number];

// Sentinel for "All" at the Branch/Section/Subject filter levels — distinct
// from "" (which still means "nothing picked yet" and drives the existing
// disabled-until-parent-selected cascade). Course and Year keep their
// existing required, single-value selection; only these three lower levels
// gain an All option, per the request.
const ALL = "__ALL__";

function ordinalYear(year: number | undefined) {
  if (year === undefined) return "—";
  if (year == null) return "—";
  const suffix = year === 1 ? "st" : year === 2 ? "nd" : year === 3 ? "rd" : "th";
  return `${year}${suffix} Year`;
}

function PrincipalInternalBatches() {
  const isCollegeAdmin = useAuthStore((st) => st.user?.realRole === "COLLEGE_ADMIN");
  // The College Office reads the marks (lib/auth/officeView.ts): View only, no Edit.
  const viewOnly = useCollegeViewOnly();
  const [courses, setCourses] = useState<Course[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  // ONLY the batches the last Load asked for (with their entries) - never the whole college.
  const [allBatches, setAllBatches] = useState<Batch[]>([]);
  // College-wide counts, from three server-side aggregates (no batch is sent for them).
  const [stats, setStats] = useState<{ totalStudents: number; submitted: number; pending: number } | null>(null);
  const [isLoadingBatches, setIsLoadingBatches] = useState(false);
  const [isLoadingData, setIsLoadingData] = useState(true);
  // Distinguishes "the load itself failed" from "the load succeeded and
  // genuinely found nothing" — a failed fetch (transient network/session
  // hiccup, dev-server restart mid-request, etc.) must never be silently
  // presented as "no marks found for this selection".
  const [loadError, setLoadError] = useState(false);

  const [courseName, setCourseName] = useState("");
  const [year, setYear] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [sectionName, setSectionName] = useState("");
  const [subjectId, setSubjectId] = useState("");
  // What the Load button last asked for. The marks table and the per-batch
  // breakdown fetches are driven by THIS snapshot, never by the live filters,
  // so nothing is shown (or fetched) until Load, and any filter change clears it.
  const [applied, setApplied] = useState<{
    courseName: string; year: string; departmentId: string; sectionName: string; subjectId: string;
  } | null>(null);
  const [search, setSearch] = useState("");

  const [sections, setSections] = useState<Section[]>([]);
  const [isLoadingSections, setIsLoadingSections] = useState(false);

  const [configByBatchId, setConfigByBatchId] = useState<Record<string, ExamConfiguration>>({});

  const [viewTarget, setViewTarget] = useState<{ batch: Batch; entry: Entry } | null>(null);
  const [editTarget, setEditTarget] = useState<{ batch: Batch; entry: Entry } | null>(null);
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const [editError, setEditError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  async function loadData() {
    setIsLoadingData(true);
    setLoadError(false);
    try {
      const [courseRes, deptRes, batchRes] = await Promise.all([
        fetch("/api/college/courses"),
        fetchDepartments(),
        fetch("/api/college/internal-exam-marks?stats=1"),
      ]);
      // Every one of these must actually succeed — a fetch resolving with a
      // non-2xx status (401 from a stale session, 500 from a dev-server
      // hiccup, etc.) does NOT throw, so without this check a failed load
      // silently falls through to "no marks found for this selection"
      // instead of a real error the user can act on.
      if (!courseRes.ok || !deptRes.ok || !batchRes.ok) {
        throw new Error("One or more requests failed");
      }
      const courseJson = (await courseRes.json()) as { courses?: Course[] };
      const deptJson = (await deptRes.json()) as { departments?: Department[] };
      const batchJson = (await batchRes.json()) as { stats?: { totalStudents: number; submitted: number; pending: number } };
      setCourses(courseJson.courses ?? []);
      setDepartments(deptJson.departments ?? []);
      setStats(batchJson.stats ?? null);
    } catch {
      setLoadError(true);
      toast({ variant: "destructive", title: "Unable to load internal marks data" });
    } finally {
      setIsLoadingData(false);
    }
  }

  useEffect(() => {
    void (async () => {
      await loadData();
    })();
  }, []);

  // The marks themselves are read only for what Load asked for: year / section / subject are
  // server-side filters, the course narrows to its Course docs, and the Exam Cell configuration
  // of each batch comes back in the same response (no request per batch).
  useEffect(() => {
    if (!applied) return;
    let cancelled = false;
    void (async () => {
      setIsLoadingBatches(true);
      setLoadError(false);
      try {
        const qs = new URLSearchParams({ year: applied.year, include: "config" });
        const ids = courses.filter((c) => c.name === applied.courseName).map((c) => c.id);
        if (ids.length > 0) qs.set("courseId", ids.join(","));
        if (applied.sectionName !== ALL) qs.set("sectionName", applied.sectionName);
        if (applied.subjectId !== ALL) qs.set("subjectId", applied.subjectId);
        const res = await fetch(`/api/college/internal-exam-marks?${qs}`);
        if (!res.ok) throw new Error("load failed");
        const json = (await res.json()) as { batches?: Batch[]; configurations?: Record<string, ExamConfiguration | null> };
        if (cancelled) return;
        setAllBatches(json.batches ?? []);
        setConfigByBatchId((prev) => {
          const next = { ...prev };
          for (const [id, c] of Object.entries(json.configurations ?? {})) if (c) next[id] = c;
          return next;
        });
      } catch {
        if (!cancelled) { setLoadError(true); toast({ variant: "destructive", title: "Unable to load internal marks" }); }
      } finally {
        if (!cancelled) setIsLoadingBatches(false);
      }
    })();
    return () => { cancelled = true; };
    // `courses` only resolves the picked course name to its Course ids; a Load is what reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied]);

  const courseNameOptions = useMemo(() => [...new Set(courses.map((c) => c.name))].sort(), [courses]);

  // A department "offers" Course + Year only when both are true: it has a
  // Course row for this course name (Course Catalog setup), AND it has
  // actually opened that year for teaching - resolveDepartmentCourseScope,
  // per-course override included, never a direct `assignedYears` read.
  const departmentById = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);

  // The union of every department's actually-assigned years for this course
  // name, not the raw 1..max(durationYears) span - Department isn't picked
  // yet at this point in the flow (Course -> Year -> Branch), so a single
  // department's own scope can't be intersected here the way other pages do;
  // instead a year only appears at all if SOME department offering this
  // course actually teaches it. No department with Years Taught means no
  // years - empty is "not configured", never "every year"
  // (lib/college/taughtYears.ts).
  const yearOptions = useMemo(() => {
    const relevant = courses.filter((c) => c.name === courseName);
    const assigned = new Set<number>();
    for (const c of relevant) {
      const dept = departmentById.get(c.departmentId);
      if (!dept) continue;
      for (const y of resolveDepartmentCourseScope(dept, c.catalogId).assignedYears) assigned.add(y);
    }
    return Array.from(assigned).sort((a, b) => a - b);
  }, [courses, courseName, departmentById]);

  const branchOptions = useMemo(() => {
    if (!courseName || !year) return [];
    const yearNum = Number(year);
    const seen = new Map<string, string>();
    courses
      .filter((c) => c.name === courseName)
      .forEach((c) => {
        const dept = departmentById.get(c.departmentId);
        if (!dept) return;
        const assignedYears = resolveDepartmentCourseScope(dept, c.catalogId).assignedYears;
        if (!assignedYears.includes(yearNum)) return;
        seen.set(dept.id, dept.name);
      });
    return [...seen.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [courses, courseName, year, departmentById]);

  // Every department-specific Course row sharing this course name — a
  // "Course" (e.g. "Bachelors of Technology") exists as one row per
  // department, so this is the set to match against whenever Department is
  // "All", and a single-element view of it whenever a specific department is
  // picked (department filtering happens separately below via each record's
  // own `department` name field, not by narrowing this set).
  const matchingCourses = useMemo(() => courses.filter((c) => c.name === courseName), [courses, courseName]);
  const matchingCourseIds = useMemo(() => new Set(matchingCourses.map((c) => c.id)), [matchingCourses]);

  const branchName = departmentId && departmentId !== ALL ? (departmentById.get(departmentId)?.name ?? "") : "";
  // Year-1 records are filed under the real branch (CSE ...) while the Branch list offers the department
  // that teaches that year (Basic Science), so a plain name match found nothing. Same year-aware rule the
  // Sections tab uses: a branch keeps its own full roster, a shared-year manager matches the years it teaches.
  const catalogIdByCourseId = useMemo(() => new Map(courses.map((c) => [c.id, c.catalogId])), [courses]);
  // Where the loaded sections / batches are filed - how a parent that holds nothing (AI, split into two
  // branches that hold the real sections) is recognised, so picking it reaches those branches' rows.
  const filedDepartmentNames = useMemo(
    () => Array.from(new Set([...sections.map((s) => s.department), ...allBatches.map((b) => b.department)].filter(Boolean))),
    [sections, allBatches]
  );
  const inBranch = useCallback(
    (branch: string, department: string, rowYear: number, courseId: string | undefined) =>
      sectionMatchesPick(departments, branch, { department, year: rowYear }, courseId ? catalogIdByCourseId.get(courseId) : undefined, filedDepartmentNames),
    [departments, catalogIdByCourseId, filedDepartmentNames]
  );

  // Sections for this course name + year, across every department that
  // offers it (Principal's session is college-wide, so omitting courseId
  // here returns the whole college's sections for that year) — filtered
  // client-side to the course actually selected. This is department-
  // agnostic on purpose: it's what lets "All" work at the Branch level
  // without a second fetch path, and the Branch/Section selects below still
  // narrow it to one department the same way they always did.
  useEffect(() => {
    void (async () => {
      if (!courseName || !year) { setSections([]); return; }
      setIsLoadingSections(true);
      try {
        const res = await fetch(`/api/college/sections?year=${year}`);
        const json = (await res.json()) as { sections?: Section[] };
        setSections((json.sections ?? []).filter((s) => matchingCourseIds.has(s.courseId)));
      } catch {
        toast({ variant: "destructive", title: "Unable to load sections" });
      } finally {
        setIsLoadingSections(false);
      }
    })();
  }, [courseName, year, matchingCourseIds]);

  // Distinct section names in scope: every department's when Branch is
  // "All", otherwise just the selected department's — same section-name
  // values `sectionName` state has always held.
  const sectionOptions = useMemo(() => {
    if (!departmentId) return [];
    const inScope = departmentId === ALL ? sections : sections.filter((s) => inBranch(branchName, s.department, s.year, s.courseId));
    return [...new Set(inScope.map((s) => s.name))].sort();
  }, [sections, departmentId, branchName, inBranch]);

  // Subjects for Course+Year, across every department offering it - sourced
  // from SubjectSemesterAssignment (the "Assign to Semester" output, actually
  // populated on every current subject), not raw master Subject docs filtered
  // by `department`/`year` - those are legacy fields no subject created since
  // the master-subject restructuring ever populates (courseId+regulation
  // scoped only, see /api/college/subjects GET's own doc-comment), which
  // silently emptied this dropdown for every current subject. Fetched once
  // per matching department's own Course doc (one courseId = one department),
  // unfiltered by semester - Internal Marks operates at Year granularity, not
  // semester, same as `allBatches` above (Batch.year, no semester field).
  const [semesterAssignments, setSemesterAssignments] = useState<SubjectSemesterAssignment[]>([]);
  useEffect(() => {
    void (async () => {
      if (!courseName || !year || matchingCourses.length === 0) { setSemesterAssignments([]); return; }
      try {
        const lists = await Promise.all(
          matchingCourses.map((c) =>
            fetch(`/api/college/subject-semester-assignments?courseId=${encodeURIComponent(c.id)}&year=${encodeURIComponent(year)}`)
              .then((r) => r.json() as Promise<{ assignments?: SubjectSemesterAssignment[] }>)
              .then((d) => d.assignments ?? [])
          )
        );
        setSemesterAssignments(lists.flat());
      } catch {
        toast({ variant: "destructive", title: "Unable to load subjects" });
      }
    })();
  }, [courseName, year, matchingCourses]);

  const subjectOptions = useMemo(() => {
    if (!courseName || !year || !departmentId) return [];
    const scoped = departmentId === ALL
      ? semesterAssignments
      : semesterAssignments.filter((a) => a.departmentId === departmentId);
    // Dedupe by subjectId - the same catalog subject can be independently
    // assigned by more than one department when Branch is "All".
    const bySubjectId = new Map<string, { id: string; name: string; code: string }>();
    for (const a of scoped) {
      if (!bySubjectId.has(a.subjectId)) {
        bySubjectId.set(a.subjectId, { id: a.subjectId, name: a.subjectName, code: a.subjectCode });
      }
    }
    return Array.from(bySubjectId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [semesterAssignments, courseName, year, departmentId]);

  function resetDownstream(from: "course" | "year" | "branch" | "section") {
    setApplied(null);
    if (from === "course") { setYear(""); setDepartmentId(""); setSectionName(""); setSubjectId(""); setSections([]); }
    if (from === "year") { setDepartmentId(""); setSectionName(""); setSubjectId(""); setSections([]); }
    if (from === "branch") { setSectionName(""); setSubjectId(""); }
    if (from === "section") { setSubjectId(""); }
  }

  // Batches carry `department` (a name) and `courseId` (joined server-side from
  // the Exam Cell's ExamConfiguration) but not a separate section/subject id
  // pairing beyond what's already on the batch. Whichever of Branch/Section/
  // Subject is "All" simply skips that one constraint — this runs against
  // `allBatches`, the Principal's real, already-loaded, unscoped batch list,
  // so "All" actually queries every matching existing record, not just a
  // label change.
  const matchingBatches = useMemo(() => {
    if (!applied) return [];
    const appliedCourseIds = new Set(courses.filter((c) => c.name === applied.courseName).map((c) => c.id));
    const appliedBranch = applied.departmentId !== ALL ? (departmentById.get(applied.departmentId)?.name ?? "") : "";
    return allBatches.filter((b) => {
      if (!appliedCourseIds.has(b.courseId ?? "")) return false;
      if (b.year !== Number(applied.year)) return false;
      if (applied.departmentId !== ALL && !inBranch(appliedBranch, b.department, b.year, b.courseId)) return false;
      if (applied.sectionName !== ALL && b.sectionName !== applied.sectionName) return false;
      if (applied.subjectId !== ALL && b.subjectId !== applied.subjectId) return false;
      return true;
    });
  }, [allBatches, applied, courses, departmentById, inBranch]);

  // Any level set to "All" means matchingBatches can span multiple distinct
  // (department, section, subject) contexts at once, so it's rendered as one
  // flat, fully-labeled table instead of the single per-batch block used
  // when every level pins to one exact record.
  const isAllMode = !!applied && (applied.departmentId === ALL || applied.sectionName === ALL || applied.subjectId === ALL);

  const flatRows = useMemo(() => {
    if (!isAllMode) return [];
    return matchingBatches
      .flatMap((batch) => batch.entries.filter(matchesSearch).map((entry) => ({ batch, entry })))
      .sort((a, b) =>
        a.batch.department.localeCompare(b.batch.department) ||
        a.batch.sectionName.localeCompare(b.batch.sectionName) ||
        a.batch.subjectName.localeCompare(b.batch.subjectName) ||
        a.entry.name.localeCompare(b.entry.name)
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAllMode, matchingBatches, search]);

  // Exam Cell configuration is fetched lazily per batch (once) rather than for
  // every batch up front, and re-fetched fresh each time a batch is opened so
  // an Exam Cell edit is reflected immediately.
  async function ensureConfig(batch: Batch): Promise<ExamConfiguration | null> {
    try {
      const res = await fetch(`/api/college/exam-configurations?subjectId=${encodeURIComponent(batch.subjectId)}`);
      const json = (await res.json()) as { configuration?: ExamConfiguration | null };
      if (json.configuration) {
        setConfigByBatchId((prev) => ({ ...prev, [batch.id]: json.configuration! }));
        return json.configuration;
      }
    } catch {
      toast({ variant: "destructive", title: "Unable to load marks breakdown" });
    }
    return null;
  }

  useEffect(() => {
    matchingBatches.forEach((b) => { if (!configByBatchId[b.id]) void ensureConfig(b); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchingBatches]);

  function activeComponentsFor(batch: Batch) {
    const config = configByBatchId[batch.id];
    if (!config) return [];
    return [...config.components].filter((c) => c.isActive).sort((a, b) => a.order - b.order);
  }

  // Added up, or Best x 0.8 + Least x 0.2 of the two Mid components when the Exam Cell chose that (midCombine.ts).
  function entryTotal(batch: Batch, entry: Entry): number {
    return internalTotal(activeComponentsFor(batch), configByBatchId[batch.id]?.midCombine, (c) => entry.componentMarks[c.id]) ?? 0;
  }

  function matchesSearch(entry: Entry): boolean {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return entry.name.toLowerCase().includes(q) || entry.rollNumber.toLowerCase().includes(q);
  }

  // Counts are institution-wide (server aggregates); the average is over the marks that are loaded.
  const totalStudents = stats?.totalStudents ?? 0;
  const submittedCount = stats?.submitted ?? 0;
  const pendingCount = stats?.pending ?? 0;
  const averagePercent = (() => {
    const submitted = allBatches.filter((b) => b.status === "SUBMITTED" && configByBatchId[b.id]);
    let sumPct = 0;
    let n = 0;
    for (const b of submitted) {
      const config = configByBatchId[b.id];
      if (!config || config.internalMaxMarks <= 0) continue;
      for (const e of b.entries) {
        sumPct += (entryTotal(b, e) / config.internalMaxMarks) * 100;
        n += 1;
      }
    }
    return n > 0 ? Math.round(sumPct / n) : null;
  })();

  function openView(batch: Batch, entry: Entry) {
    setViewTarget({ batch, entry });
    if (!configByBatchId[batch.id]) void ensureConfig(batch);
  }

  async function openEdit(batch: Batch, entry: Entry) {
    const config = configByBatchId[batch.id] ?? (await ensureConfig(batch));
    if (!config) return;
    setEditTarget({ batch, entry });
    setEditError(null);
    setEditValues(
      Object.fromEntries(
        [...config.components].filter((c) => c.isActive).map((c) => [c.id, entry.componentMarks[c.id] == null ? "" : String(entry.componentMarks[c.id])])
      )
    );
  }

  function handleEditValueChange(componentId: string, raw: string, maxMarks: number, label: string) {
    setEditValues((v) => ({ ...v, [componentId]: raw }));
    const n = Number(raw);
    if (raw.trim() && (!Number.isFinite(n) || n < 0 || n > maxMarks)) {
      setEditError(`Maximum allowed marks for ${label} is ${maxMarks}.`);
    } else {
      setEditError(null);
    }
  }

  async function handleSaveEdit() {
    if (!editTarget) return;
    const config = configByBatchId[editTarget.batch.id];
    if (!config) return;
    const activeComponents = [...config.components].filter((c) => c.isActive);
    for (const c of activeComponents) {
      const raw = editValues[c.id];
      const n = Number(raw);
      if (raw?.trim() && (!Number.isFinite(n) || n < 0 || n > c.maxMarks)) {
        setEditError(`Maximum allowed marks for ${c.name} is ${c.maxMarks}.`);
        return;
      }
    }
    setIsSaving(true);
    try {
      const componentMarks = Object.fromEntries(
        activeComponents.map((c) => {
          const raw = editValues[c.id];
          return [c.id, raw?.trim() ? Number(raw) : null];
        })
      );
      const res = await fetch(`/api/college/internal-exam-marks/${editTarget.batch.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries: [{ studentId: editTarget.entry.studentId, componentMarks }] }),
      });
      const json = (await res.json()) as { batch?: Batch; error?: string };
      if (!res.ok || !json.batch) throw new Error(json.error ?? "Unable to save changes");
      // PATCH returns the raw Firestore document — it never carries
      // courseId/courseName, since those are synthesized client-side only by
      // the initial list load (joined from the Exam Cell's ExamConfiguration,
      // never persisted on the batch itself). Replacing the batch outright
      // with the PATCH response would silently drop that enrichment and make
      // matchingBatches' `matchingCourseIds.has(b.courseId)` filter fail,
      // vanishing the just-edited record from the current selection. Merge
      // over the previous object instead so every real field the server
      // returns (entries, enteredCount, lastModifiedBy, ...) updates, while
      // client-only fields the server never sends are preserved.
      setAllBatches((prev) => prev.map((b) => (b.id === json.batch!.id ? { ...b, ...json.batch! } : b)));
      toast({ variant: "success", title: `Marks updated for ${editTarget.entry.name}` });
      setEditTarget(null);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save changes" });
    } finally {
      setIsSaving(false);
    }
  }

  const summaryCards = [
    { label: "Total Students", value: totalStudents, icon: Users, tile: "bg-blue-50 text-blue-600" },
    { label: "Submitted", value: submittedCount, icon: CheckCircle2, tile: "bg-emerald-50 text-emerald-600" },
    { label: "Pending", value: pendingCount, icon: Clock, tile: "bg-amber-50 text-amber-600" },
    { label: applied ? "Average (this selection)" : "Average Internal Marks", value: averagePercent != null ? `${averagePercent}%` : "—", icon: BarChart3, tile: "bg-purple-50 text-purple-600" },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Internal Marks"
        description="Internal assessment management for the institution."
        actions={
          <div className="flex gap-2">
          {/* The College Admin enters a stalled section's marks for its faculty (lib/exams/onBehalf.ts). */}
          {isCollegeAdmin && (
            <Button asChild size="sm"><Link href="/college-admin/internal-marks/enter"><Pencil className="h-3.5 w-3.5" /> Enter on Behalf</Link></Button>
          )}
          <Button variant="outline" size="sm" onClick={() => { void loadData(); setApplied((a) => (a ? { ...a } : a)); }} disabled={isLoadingData || isLoadingBatches}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
          </div>
        }
      />

      {loadError && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Unable to load Internal Marks data — this is a connection/loading problem, not an indication that no marks exist.
          </span>
          <Button variant="outline" size="sm" onClick={() => void loadData()}>Retry</Button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {summaryCards.map((c) => {
          const Icon = c.icon;
          return (
            <Card key={c.label}>
              <CardContent className="flex items-center gap-3 p-4">
                <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${c.tile}`}>
                  <Icon className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-foreground">{isLoadingData ? "—" : c.value}</p>
                  <p className="text-xs text-muted-foreground">{c.label}</p>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Filter Internal Marks</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-2">
              <Label>Course</Label>
              <Select value={courseName} onValueChange={(v) => { setCourseName(v); resetDownstream("course"); }} disabled={isLoadingData}>
                <SelectTrigger><SelectValue placeholder={isLoadingData ? "Loading…" : "Select course"} /></SelectTrigger>
                <SelectContent>
                  {courseNameOptions.map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Year</Label>
              <Select value={year} onValueChange={(v) => { setYear(v); resetDownstream("year"); }} disabled={!courseName}>
                <SelectTrigger><SelectValue placeholder="Select year" /></SelectTrigger>
                <SelectContent>
                  {yearOptions.map((y) => <SelectItem key={y} value={String(y)}>{ordinalYear(y)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Branch / Department</Label>
              <Select value={departmentId} onValueChange={(v) => { setDepartmentId(v); resetDownstream("branch"); }} disabled={!year}>
                <SelectTrigger><SelectValue placeholder="Select branch" /></SelectTrigger>
                <SelectContent>
                  {branchOptions.length === 0 ? (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">No branches offer this course</div>
                  ) : (
                    <SelectItem value={ALL}>All Departments</SelectItem>
                  )}
                  {branchOptions.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Section</Label>
              <Select value={sectionName} onValueChange={(v) => { setSectionName(v); resetDownstream("section"); }} disabled={!departmentId || isLoadingSections}>
                <SelectTrigger><SelectValue placeholder={isLoadingSections ? "Loading…" : "Select section"} /></SelectTrigger>
                <SelectContent>
                  {sectionOptions.length === 0 ? (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">No sections found</div>
                  ) : (
                    <SelectItem value={ALL}>All Sections</SelectItem>
                  )}
                  {sectionOptions.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Subject</Label>
              <Select value={subjectId} onValueChange={(v) => { setSubjectId(v); setApplied(null); }} disabled={!sectionName}>
                <SelectTrigger><SelectValue placeholder="Select subject" /></SelectTrigger>
                <SelectContent>
                  {subjectOptions.length === 0 ? (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">No subjects found</div>
                  ) : (
                    <SelectItem value={ALL}>All Subjects</SelectItem>
                  )}
                  {subjectOptions.map((s) => <SelectItem key={s.id} value={s.id}>{s.name} ({s.code})</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2 flex flex-col justify-end">
              <Button
                onClick={() => courseName && year && departmentId && sectionName && subjectId && setApplied({ courseName, year, departmentId, sectionName, subjectId })}
                disabled={!courseName || !year || !departmentId || !sectionName || !subjectId}
              >
                <Search className="h-4 w-4 mr-2" />{applied ? "Reload Marks" : "Load Marks"}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {!applied && !loadError && (
        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          Select a course, year, branch, section and subject, then press Load Marks.
        </div>
      )}

      {applied && isLoadingBatches && (
        <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-16 rounded-md border bg-muted/30 animate-pulse" />)}</div>
      )}

      {!loadError && applied && !isLoadingBatches && matchingBatches.length === 0 && (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            No internal exam marks found for this selection — either no faculty has been assigned to teach it yet,
            or marks entry hasn&rsquo;t started.
          </CardContent>
        </Card>
      )}

      {!isLoadingBatches && !isAllMode && matchingBatches.map((batch) => {
        const config = configByBatchId[batch.id];
        const activeComponents = activeComponentsFor(batch);
        const visibleEntries = batch.entries.filter(matchesSearch);
        return (
          <div key={batch.id} className="space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                {courseName} • {ordinalYear(Number(year))} • {branchName} • Section {sectionName}
              </h2>
              <p className="text-xs text-muted-foreground">
                Subject: {batch.subjectName} ({batch.subjectCode}) — Internal Exam
              </p>
            </div>

            <div className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900 sm:flex-row sm:items-center sm:justify-between">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                Faculty: <strong>{batch.facultyName}</strong>
                <span className="mx-1 text-blue-300">|</span>
                Internal Maximum: <strong>{config ? config.internalMaxMarks : "—"}</strong>
                <span className="mx-1 text-blue-300">|</span>
                Students: <strong>{batch.totalStudents}</strong>
              </span>
              <Badge variant={batch.status === "SUBMITTED" ? "approved" : "pending"}>
                {batch.status === "SUBMITTED" ? "Submitted" : "Pending"}
              </Badge>
            </div>

            <div className="relative sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by student name or Regd. No"
                className="pl-9"
              />
            </div>

            {!config ? (
              <div className="h-40 rounded-lg border bg-muted/30 animate-pulse" />
            ) : (
              <Card className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3">Regd. No.</th>
                        <th className="px-4 py-3">Student</th>
                        {activeComponents.map((c) => (
                          <th key={c.id} className="px-4 py-3 whitespace-nowrap">{c.name} (Max {c.maxMarks})</th>
                        ))}
                        <th className="px-4 py-3">Total</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3" />
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {visibleEntries.map((entry) => (
                        <tr key={entry.studentId}>
                          <td className="px-4 py-2.5">{entry.rollNumber}</td>
                          <td className="px-4 py-2.5 font-medium text-foreground">{entry.name}</td>
                          {activeComponents.map((c) => (
                            <td key={c.id} className="px-4 py-2.5">{entry.componentMarks[c.id] ?? "—"}/{c.maxMarks}</td>
                          ))}
                          <td className="px-4 py-2.5 font-semibold text-foreground">{entryTotal(batch, entry)}/{config.internalMaxMarks}</td>
                          <td className="px-4 py-2.5">
                            <Badge variant={batch.status === "SUBMITTED" ? "approved" : "pending"} className="text-xs">
                              {batch.status === "SUBMITTED" ? "Submitted" : "Pending"}
                            </Badge>
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="flex justify-end gap-1">
                              <Button variant="ghost" size="sm" onClick={() => openView(batch, entry)}>
                                <Eye className="h-3.5 w-3.5" /> View
                              </Button>
                              {batch.status === "SUBMITTED" && !viewOnly && (
                                <Button variant="ghost" size="sm" onClick={() => void openEdit(batch, entry)}>
                                  <Pencil className="h-3.5 w-3.5" /> Edit
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                      {visibleEntries.length === 0 && (
                        <tr>
                          <td colSpan={activeComponents.length + 5} className="px-4 py-8 text-center text-sm text-muted-foreground">
                            No students match your search.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </div>
        );
      })}

      {/* One or more of Branch/Section/Subject is "All" — matchingBatches can
          span multiple departments/sections/subjects at once, so every row
          carries its own identifying context instead of sharing one header. */}
      {!isLoadingBatches && isAllMode && (
        <div className="space-y-3">
          <div className="relative sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by student name or Regd. No"
              className="pl-9"
            />
          </div>

          {flatRows.length > 0 ? (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Student</th>
                      <th className="px-4 py-3">Department</th>
                      <th className="px-4 py-3">Course</th>
                      <th className="px-4 py-3">Year</th>
                      <th className="px-4 py-3">Section</th>
                      <th className="px-4 py-3">Subject</th>
                      <th className="px-4 py-3">Faculty</th>
                      <th className="px-4 py-3">Total</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {flatRows.map(({ batch, entry }) => {
                      const config = configByBatchId[batch.id];
                      return (
                        <tr key={`${batch.id}-${entry.studentId}`}>
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-foreground">{entry.name}</p>
                            <p className="text-xs text-muted-foreground">{entry.rollNumber}</p>
                          </td>
                          <td className="px-4 py-2.5">{batch.department}</td>
                          <td className="px-4 py-2.5">{batch.courseName ?? courseName}</td>
                          <td className="px-4 py-2.5">{ordinalYear(batch.year)}</td>
                          <td className="px-4 py-2.5">{batch.sectionName}</td>
                          <td className="px-4 py-2.5">{batch.subjectName}</td>
                          <td className="px-4 py-2.5">{batch.facultyName}</td>
                          <td className="px-4 py-2.5 font-semibold text-foreground">
                            {config ? `${entryTotal(batch, entry)}/${config.internalMaxMarks}` : "—"}
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge variant={batch.status === "SUBMITTED" ? "approved" : "pending"} className="text-xs">
                              {batch.status === "SUBMITTED" ? "Submitted" : "Pending"}
                            </Badge>
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="flex justify-end gap-1">
                              <Button variant="ghost" size="sm" onClick={() => openView(batch, entry)}>
                                <Eye className="h-3.5 w-3.5" /> View
                              </Button>
                              {batch.status === "SUBMITTED" && !viewOnly && (
                                <Button variant="ghost" size="sm" onClick={() => void openEdit(batch, entry)}>
                                  <Pencil className="h-3.5 w-3.5" /> Edit
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : (
            matchingBatches.length > 0 && (
              <Card>
                <CardContent className="py-8 text-center text-sm text-muted-foreground">
                  No students match your search.
                </CardContent>
              </Card>
            )
          )}
        </div>
      )}

      {/* View — read-only detail */}
      <Dialog open={!!viewTarget} onOpenChange={(open) => !open && setViewTarget(null)}>
        <DialogContent className="max-w-lg">
          {viewTarget && (
            <>
              <DialogHeader>
                <DialogTitle>{viewTarget.entry.name}</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 text-sm">
                <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                  <div><p className="text-xs text-muted-foreground">Regd. No</p><p className="font-medium">{viewTarget.entry.rollNumber}</p></div>
                  <div><p className="text-xs text-muted-foreground">Course</p><p className="font-medium">{viewTarget.batch.courseName ?? courseName} · {ordinalYear(viewTarget.batch.year)}</p></div>
                  <div><p className="text-xs text-muted-foreground">Branch</p><p className="font-medium">{viewTarget.batch.department}</p></div>
                  <div><p className="text-xs text-muted-foreground">Section</p><p className="font-medium">{viewTarget.batch.sectionName}</p></div>
                  <div><p className="text-xs text-muted-foreground">Subject</p><p className="font-medium">{viewTarget.batch.subjectName}</p></div>
                  <div><p className="text-xs text-muted-foreground">Faculty</p><p className="font-medium">{viewTarget.batch.facultyName}</p></div>
                </div>

                <div className="rounded-md border p-3">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Internal Marks Breakdown</p>
                  {configByBatchId[viewTarget.batch.id] ? (
                    <div className="space-y-1.5">
                      {activeComponentsFor(viewTarget.batch).map((c) => (
                        <div key={c.id} className="flex justify-between">
                          <span className="text-muted-foreground">{c.name}</span>
                          <span className="font-medium">{viewTarget.entry.componentMarks[c.id] ?? "—"}/{c.maxMarks}</span>
                        </div>
                      ))}
                      <div className="mt-2 flex justify-between border-t pt-2 font-semibold">
                        <span>Total</span>
                        <span>{entryTotal(viewTarget.batch, viewTarget.entry)}/{configByBatchId[viewTarget.batch.id].internalMaxMarks}</span>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">Loading…</p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-t pt-3">
                  <div><p className="text-xs text-muted-foreground">Submission Status</p><p className="font-medium">{viewTarget.batch.status === "SUBMITTED" ? "Submitted" : "Pending"}</p></div>
                  <div><p className="text-xs text-muted-foreground">Submitted At</p><p className="font-medium">{viewTarget.batch.submittedAt ? formatDateTime(viewTarget.batch.submittedAt) : "—"}</p></div>
                  {viewTarget.batch.lastModifiedByName && (
                    <>
                      <div><p className="text-xs text-muted-foreground">Last Modified By</p><p className="font-medium">{viewTarget.batch.lastModifiedByName}</p></div>
                      <div><p className="text-xs text-muted-foreground">Last Modified At</p><p className="font-medium">{viewTarget.batch.lastModifiedAt ? formatDateTime(viewTarget.batch.lastModifiedAt) : "—"}</p></div>
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit — Principal correction of already-submitted marks */}
      <Dialog open={!!editTarget} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent className="max-w-lg">
          {editTarget && configByBatchId[editTarget.batch.id] && (
            <>
              <DialogHeader>
                <DialogTitle>Edit Marks — {editTarget.entry.name}</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                {activeComponentsFor(editTarget.batch).map((c) => (
                  <div key={c.id} className="space-y-1.5">
                    <Label>{c.name}</Label>
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        min={0}
                        max={c.maxMarks}
                        value={editValues[c.id] ?? ""}
                        onChange={(e) => handleEditValueChange(c.id, e.target.value, c.maxMarks, c.name)}
                        className="w-24"
                      />
                      <span className="text-sm text-muted-foreground">/ {c.maxMarks}</span>
                    </div>
                  </div>
                ))}
                {editError && <p className="text-sm text-destructive">{editError}</p>}
                <div className="flex justify-between border-t pt-3 text-sm font-semibold">
                  <span>Total</span>
                  <span>
                    {internalTotal(activeComponentsFor(editTarget.batch), configByBatchId[editTarget.batch.id]?.midCombine, (c) => (editValues[c.id] ? Number(editValues[c.id]) || 0 : null)) ?? 0}
                    {" / "}
                    {configByBatchId[editTarget.batch.id].internalMaxMarks}
                  </span>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditTarget(null)}>Cancel</Button>
                <Button onClick={() => void handleSaveEdit()} loading={isSaving} disabled={!!editError}>Save Changes</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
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

export default function PrincipalInternalMarksPage() {
  const [tab, setTab] = useState<"mid" | "internal">("mid");
  return (
    <div className="space-y-4">
      <MarksTabs tab={tab} setTab={setTab} />
      {tab === "mid" ? (
        <div className="space-y-5">
          <PageHeader title="Mid Marks" description="Once the Exam Cell freezes the mid marks, those of every section can be downloaded in the college template in either PDF or Excel format." />
          <SectionMidMarksReport />
        </div>
      ) : <PrincipalInternalBatches />}
    </div>
  );
}
