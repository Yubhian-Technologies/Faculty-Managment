"use client";

import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Plus, Save, Search, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { resolveDepartmentCourseScope } from "@/lib/college/academicStructure";
import { EXAM_TYPE_LABELS } from "@/types";
import type { Course, Department, ExamConfiguration, ExamType, MidCombineRule } from "@/types";
import { breakdownTotal as combinedTotal, MID_COMBINE_LABELS, midCombineError, ruleOf } from "@/lib/exams/midCombine";
import { yearOptionLabel } from "@/lib/academic/format";

const EXAM_TYPES: ExamType[] = ["THEORY", "LAB"];

function ordinalYear(year: number) {
  const suffix = year === 1 ? "st" : year === 2 ? "nd" : year === 3 ? "rd" : "th";
  return `${year}${suffix} Year`;
}

interface ComponentForm {
  id: string;
  name: string;
  maxMarks: string;
  description: string;
  isActive: boolean;
  /** Marks from Mid N's question paper (question by question), or none = typed as one number. */
  midNumber?: number;
  cea?: boolean;
  /** Mid I / Mid II of the Best x 0.8 + Least x 0.2 pair (only under that rule). */
  combineAs?: 1 | 2;
}

function emptyComponent(): ComponentForm {
  return { id: `new_${Math.random().toString(36).slice(2)}`, name: "", maxMarks: "", description: "", isActive: true };
}

function ExamCellConfigureForm({ embedded }: { embedded: boolean }) {
  const searchParams = useSearchParams();
  const preselectedCourseId = searchParams.get("courseId");
  const preselectedYear = searchParams.get("year");
  const preselectedExamType = searchParams.get("examType") as ExamType | null;

  const [courses, setCourses] = useState<Course[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(true);

  const [courseName, setCourseName] = useState("");
  const [year, setYear] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [examType, setExamType] = useState<ExamType | "">("");

  const [internalMaxMarks, setInternalMaxMarks] = useState("");
  const [externalMaxMarks, setExternalMaxMarks] = useState("");
  const [components, setComponents] = useState<ComponentForm[]>([emptyComponent()]);
  const [midCombine, setMidCombine] = useState<MidCombineRule>("ADD");
  const [existingConfig, setExistingConfig] = useState<ExamConfiguration | null>(null);
  const [isLoadingConfig, setIsLoadingConfig] = useState(false);
  const [saving, setSaving] = useState(false);
  // What the Load button last asked for - the configuration is fetched for
  // this, never while the filters are still being chosen. Any filter change
  // clears it (see resetConfigFields).
  const [applied, setApplied] = useState<{ courseId: string; year: string; examType: ExamType } | null>(null);

  useEffect(() => {
    void (async () => {
      setIsLoadingData(true);
      try {
        const [courseRes, deptRes] = await Promise.all([
          fetch("/api/college/courses"),
          fetchDepartments(),
        ]);
        const courseJson = (await courseRes.json()) as { courses?: Course[] };
        const deptJson = (await deptRes.json()) as { departments?: Department[] };
        const loadedCourses = courseJson.courses ?? [];
        setCourses(loadedCourses);
        setDepartments(deptJson.departments ?? []);

        // Pre-select everything from ?courseId=&year=&examType= (the
        // dashboard's "Edit" links), now that this same load has the data
        // needed to resolve it.
        if (preselectedCourseId && preselectedYear) {
          const course = loadedCourses.find((c) => c.id === preselectedCourseId);
          if (course) {
            setCourseName(course.name);
            setYear(preselectedYear);
            setDepartmentId(course.departmentId);
            if (preselectedExamType && EXAM_TYPES.includes(preselectedExamType)) {
              setExamType(preselectedExamType);
              // A link that names the full identity (dashboard "Edit") opens it directly.
              setApplied({ courseId: course.id, year: preselectedYear, examType: preselectedExamType });
            }
          }
        }
      } catch {
        toast({ variant: "destructive", title: "Unable to load academic data" });
      } finally {
        setIsLoadingData(false);
      }
    })();
    // Intentionally mount-only — preselectedCourseId/Year are read from the
    // URL once; re-running this whole fetch if they changed would be unnecessary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const departmentNameById = useMemo(() => new Map(departments.map((d) => [d.id, d.name])), [departments]);
  const departmentById = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);

  const courseNameOptions = useMemo(() => [...new Set(courses.map((c) => c.name))].sort(), [courses]);

  // The union of every department's actually-assigned years for this course
  // name, not the raw 1..max(durationYears) span - Department isn't picked
  // yet at this point (Course -> Year -> Branch), so a year only appears at
  // all if SOME department offering this course actually teaches it. No
  // department with Years Taught means no years: empty is "not configured",
  // never "every year" (lib/college/taughtYears.ts).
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

  // Previously offered every department that merely owns a Course row for
  // this course name, regardless of the picked Year - a department that only
  // teaches Year 1 of a shared 4-year B.Tech showed up as a Branch choice
  // even with Year 3 selected. Scoped the same way Principal's Internal
  // Marks page is (resolveDepartmentCourseScope, per-course override
  // included).
  //
  // A department with NO explicit assignedYears (flat or per-course
  // override) is unconfigured: it offers no year until its Years Taught is
  // set. Empty never means "every year of the course" - the sections/students/
  // subjects routes and this page's yearOptions all agree
  // (lib/college/taughtYears.ts).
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
        const offersYear = assignedYears.includes(yearNum);
        if (!offersYear) return;
        seen.set(c.departmentId, departmentNameById.get(c.departmentId) ?? c.departmentId);
      });
    return [...seen.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [courses, courseName, year, departmentById, departmentNameById]);

  const resolvedCourse = useMemo(
    () => courses.find((c) => c.name === courseName && c.departmentId === departmentId) ?? null,
    [courses, courseName, departmentId]
  );

  const branchName = departmentNameById.get(departmentId) ?? "";

  function resetConfigFields() {
    setApplied(null);
    setExistingConfig(null);
    setInternalMaxMarks("");
    setExternalMaxMarks("");
    setComponents([emptyComponent()]);
    setMidCombine("ADD");
  }

  function resetDownstream(from: "course" | "year") {
    if (from === "course") { setYear(""); setDepartmentId(""); setExamType(""); resetConfigFields(); }
    if (from === "year") { setDepartmentId(""); setExamType(""); resetConfigFields(); }
  }

  function handleBranchChange(v: string) {
    setDepartmentId(v);
    setExamType("");
    resetConfigFields();
  }

  function handleExamTypeChange(v: string) {
    setExamType(v as ExamType);
    resetConfigFields();
  }

  // Load the configuration for the applied course + year + examType - the
  // FULL identity (branch is implied by courseId), no subject involved.
  useEffect(() => {
    if (!applied) return;
    void (async () => {
      setIsLoadingConfig(true);
      try {
        const res = await fetch(`/api/college/exam-configurations?courseId=${applied.courseId}&year=${applied.year}&examType=${applied.examType}`);
        const json = (await res.json()) as { configuration?: ExamConfiguration | null };
        if (json.configuration) {
          const cfg = json.configuration;
          setExistingConfig(cfg);
          setInternalMaxMarks(String(cfg.internalMaxMarks));
          setExternalMaxMarks(String(cfg.externalMaxMarks));
          setMidCombine(ruleOf(cfg.midCombine));
          setComponents(
            [...cfg.components]
              .sort((a, b) => a.order - b.order)
              .map((c) => ({ id: c.id, name: c.name, maxMarks: String(c.maxMarks), description: c.description ?? "", isActive: c.isActive, ...(c.midNumber ? { midNumber: c.midNumber } : {}), ...(c.cea ? { cea: true } : {}), ...(c.combineAs ? { combineAs: c.combineAs } : {}) }))
          );
        } else {
          setExistingConfig(null);
          setInternalMaxMarks("");
          setExternalMaxMarks("");
          setComponents([emptyComponent()]);
          setMidCombine("ADD");
        }
      } catch {
        toast({ variant: "destructive", title: "Unable to load configuration" });
      } finally {
        setIsLoadingConfig(false);
      }
    })();
  }, [applied]);

  // A configuration already saved for this exact course+year+branch+examType
  // is locked to view-only - Exam Cell can look at it but never edit/re-save
  // it (see the POST route's matching 409 guard), so re-saving the same
  // identity can never silently overwrite what's there.
  const isViewOnly = existingConfig !== null;

  // A college that prepares question papers: a component may take its marks from a Mid's paper.
  const [paperMids, setPaperMids] = useState(0);
  useEffect(() => {
    fetch("/api/college/exam-mid-settings").then((r) => (r.ok ? r.json() : null))
      .then((d: { settings?: { midPreparation?: string; midCount?: number } } | null) => setPaperMids(d?.settings?.midPreparation === "PAPERS" ? d.settings.midCount || 2 : 0)).catch(() => undefined);
  }, []);

  /** Saved configurations can still change where a component's marks come from (nothing else). */
  async function linkMid(componentId: string, midNumber: number | null, cea = false) {
    updateComponent(componentId, { midNumber: midNumber ?? undefined, cea: cea || undefined });
    if (!existingConfig) return;
    const res = await fetch("/api/college/exam-configurations", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: existingConfig.id, componentId, midNumber, cea }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) toast({ variant: "destructive", title: json.error ?? "Unable to save" });
    else toast({ variant: "success", title: cea ? "Marks now come from CIE (the units added up and scaled)" : midNumber ? `Marks now come from the Mid ${midNumber} question paper` : "Marks are typed as one number" });
  }

  function updateComponent(id: string, patch: Partial<ComponentForm>) {
    setComponents((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }
  function addComponent() {
    setComponents((list) => [...list, emptyComponent()]);
  }
  function removeComponent(id: string) {
    setComponents((list) => (list.length > 1 ? list.filter((c) => c.id !== id) : list));
  }

  // Under Best x 0.8 + Least x 0.2 the Mid I / Mid II pair counts once (lib/exams/midCombine.ts).
  const named = components.filter((c) => c.name.trim()).map((c) => ({ ...c, maxMarks: Number(c.maxMarks) || 0 }));
  const breakdownTotal = combinedTotal(named, midCombine);
  const combineError = midCombineError(named, midCombine);
  const internalMax = Number(internalMaxMarks) || 0;
  const hasNamedComponent = named.length > 0;
  const breakdownMatches = hasNamedComponent && internalMax > 0 && breakdownTotal === internalMax && !combineError;

  async function handleSave() {
    if (!resolvedCourse || !year || !examType || isViewOnly) return;
    const cleanComponents = components.filter((c) => c.name.trim());
    if (cleanComponents.length === 0) {
      toast({ variant: "destructive", title: "Add at least one internal marks component" });
      return;
    }
    if (!breakdownMatches) {
      toast({
        variant: "destructive",
        title: combineError ?? `Breakdown total must equal the Internal Maximum Marks (${internalMax}). Current total: ${breakdownTotal}.`,
      });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/college/exam-configurations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId: resolvedCourse.id,
          courseName: resolvedCourse.name,
          department: branchName,
          year: Number(year),
          examType,
          internalMaxMarks: internalMax,
          externalMaxMarks: Number(externalMaxMarks) || 0,
          midCombine,
          components: cleanComponents.map((c, i) => ({
            id: c.id.startsWith("new_") ? undefined : c.id,
            name: c.name.trim(),
            maxMarks: Number(c.maxMarks) || 0,
            description: c.description.trim() || undefined,
            order: i,
            isActive: c.isActive,
            ...(c.midNumber ? { midNumber: c.midNumber } : {}),
            ...(c.cea ? { cea: true } : {}),
            ...(midCombine === "BEST_80_20" && c.combineAs ? { combineAs: c.combineAs } : {}),
          })),
        }),
      });
      const json = (await res.json()) as { configuration?: ExamConfiguration; error?: string };
      if (!res.ok || !json.configuration) throw new Error(json.error ?? "Unable to save configuration");
      setExistingConfig(json.configuration);
      toast({ variant: "success", title: "Examination configuration saved" });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save configuration" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {embedded ? (
        <p className="text-sm text-muted-foreground">Select a course, year and branch, then set the Internal and External marks and their breakdown for every subject taught under it.</p>
      ) : (
        <PageHeader
          title="Configure Examination"
          description="Select a course, year and branch, then set the Internal and External marks and their breakdown for every subject taught under it."
        />
      )}

      <Card>
        <CardContent className="pt-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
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
                  {yearOptions.map((y) => <SelectItem key={y} value={String(y)}>{yearOptionLabel(y)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Branch</Label>
              <Select value={departmentId} onValueChange={handleBranchChange} disabled={!year}>
                <SelectTrigger><SelectValue placeholder="Select branch" /></SelectTrigger>
                <SelectContent>
                  {branchOptions.length === 0 && (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">No branches offer this course</div>
                  )}
                  {branchOptions.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Exam Type</Label>
              <Select value={examType} onValueChange={handleExamTypeChange} disabled={!departmentId}>
                <SelectTrigger><SelectValue placeholder="Select exam type" /></SelectTrigger>
                <SelectContent>
                  {EXAM_TYPES.map((t) => <SelectItem key={t} value={t}>{EXAM_TYPE_LABELS[t]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2 flex flex-col justify-end">
              <Button
                onClick={() => resolvedCourse && year && examType && setApplied({ courseId: resolvedCourse.id, year, examType })}
                disabled={!resolvedCourse || !year || !examType}
              >
                <Search className="h-4 w-4 mr-2" />{applied ? "Reload" : "Load Configuration"}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {!applied && (
        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          Select a course, year, branch and exam type, then press Load Configuration.
        </div>
      )}

      {applied && (
        isLoadingConfig ? (
          <div className="h-72 rounded-lg border bg-muted/30 animate-pulse" />
        ) : (
          <>
            {isViewOnly && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
                Configuration already done.
              </div>
            )}

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">
                  Examination Configuration — {courseName} · {ordinalYear(Number(year))} · {branchName} · {EXAM_TYPE_LABELS[examType as ExamType]}
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  This single configuration applies to every {EXAM_TYPE_LABELS[examType as ExamType].toLowerCase()} subject taught under {courseName} · {ordinalYear(Number(year))} · {branchName}.
                </p>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Internal Maximum Marks</Label>
                  <Input type="number" min={0} value={internalMaxMarks} onChange={(e) => setInternalMaxMarks(e.target.value)} placeholder="30" disabled={isViewOnly} />
                </div>
                <div className="space-y-2">
                  <Label>External Maximum Marks</Label>
                  <Input type="number" min={0} value={externalMaxMarks} onChange={(e) => setExternalMaxMarks(e.target.value)} placeholder="70" disabled={isViewOnly} />
                </div>
                {(internalMax > 0 || Number(externalMaxMarks) > 0) && (
                  <p className="sm:col-span-2 text-xs text-muted-foreground">
                    Overall Maximum Marks: <strong className="text-foreground">{internalMax + (Number(externalMaxMarks) || 0)}</strong>
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Internal Marks Breakdown</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                  <Label htmlFor="mid-combine">How the Mids Count</Label>
                  <select id="mid-combine" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={midCombine} disabled={isViewOnly}
                    onChange={(e) => setMidCombine(ruleOf(e.target.value))}>
                    {(Object.keys(MID_COMBINE_LABELS) as MidCombineRule[]).map((r) => <option key={r} value={r}>{MID_COMBINE_LABELS[r]}</option>)}
                  </select>
                  {midCombine === "BEST_80_20" && (
                    <p className="text-xs text-muted-foreground">Mark the two Mid components as Mid I and Mid II. They need the same maximum marks, which count once in the Internal Maximum Marks.</p>
                  )}
                </div>
                <div className="space-y-2">
                  {components.map((c) => (
                    <div key={c.id} className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center">
                      <div className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-3">
                        <Input
                          value={c.name}
                          onChange={(e) => updateComponent(c.id, { name: e.target.value })}
                          placeholder="Component name (for example Quizzes)"
                          disabled={isViewOnly}
                        />
                        <Input
                          type="number"
                          min={0}
                          value={c.maxMarks}
                          onChange={(e) => updateComponent(c.id, { maxMarks: e.target.value })}
                          placeholder="Maximum marks"
                          disabled={isViewOnly}
                        />
                        <Input
                          value={c.description}
                          onChange={(e) => updateComponent(c.id, { description: e.target.value })}
                          placeholder="Description (optional)"
                          disabled={isViewOnly}
                        />
                      </div>
                      <div className="flex items-center gap-3">
                        {midCombine === "BEST_80_20" && (
                          <select aria-label={`Whether ${c.name || "this component"} is Mid I or Mid II`} className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                            value={c.combineAs ?? ""} disabled={isViewOnly}
                            onChange={(e) => updateComponent(c.id, { combineAs: e.target.value === "1" ? 1 : e.target.value === "2" ? 2 : undefined })}>
                            <option value="">Added On</option>
                            <option value="1">Mid I</option>
                            <option value="2">Mid II</option>
                          </select>
                        )}
                        {existingConfig && (
                          <select aria-label={`Where ${c.name || "this component"}'s marks come from`} className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                            value={c.cea ? "CEA" : c.midNumber ?? ""} onChange={(e) => void (e.target.value === "CEA" ? linkMid(c.id, null, true) : linkMid(c.id, e.target.value ? Number(e.target.value) : null))}>
                            <option value="">Typed as one number</option>
                            {Array.from({ length: paperMids }, (_, i) => i + 1).map((n) => <option key={n} value={n}>From Mid {n} paper (per question)</option>)}
                            <option value="CEA">From CIE (R26 units, added up)</option>
                          </select>
                        )}
                        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Checkbox checked={c.isActive} onCheckedChange={(v) => updateComponent(c.id, { isActive: v === true })} disabled={isViewOnly} />
                          Active
                        </label>
                        <Button type="button" variant="ghost" size="sm" onClick={() => removeComponent(c.id)} disabled={isViewOnly || components.length === 1}>
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                <Button type="button" variant="outline" size="sm" className="mt-3" onClick={addComponent} disabled={isViewOnly}>
                  <Plus className="h-3.5 w-3.5" /> Add Component
                </Button>

                <div
                  className={`mt-4 flex items-center justify-between rounded-md border px-3 py-2 text-sm ${
                    breakdownMatches ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"
                  }`}
                >
                  <span>Breakdown Total (active components)</span>
                  <span className="font-semibold">{breakdownTotal} / {internalMax || "—"}</span>
                </div>
                {!breakdownMatches && internalMax > 0 && hasNamedComponent && (
                  <p className="mt-2 text-xs text-destructive">
                    {combineError ?? `Breakdown total must equal the Internal Maximum Marks (${internalMax}). Current total: ${breakdownTotal}.`}
                  </p>
                )}
              </CardContent>
            </Card>

            <div className="flex justify-end">
              <Button onClick={() => void handleSave()} loading={saving} disabled={isViewOnly || !breakdownMatches || saving}>
                <Save className="h-4 w-4" /> Save Configuration
              </Button>
            </div>
          </>
        )
      )}
    </div>
  );
}

/**
 * The Internal / External marks configuration (per course, year, branch and
 * exam type) - shown as the "Marks" tab of Exam Cell > Mid Configuration
 * (`embedded` drops its own page header). Reads ?courseId=&year=&examType=.
 */
export function ExamConfigurationPanel({ embedded = false }: { embedded?: boolean }) {
  return (
    <Suspense fallback={<div className="h-64 rounded-lg border bg-muted/30 animate-pulse" />}>
      <ExamCellConfigureForm embedded={embedded} />
    </Suspense>
  );
}
