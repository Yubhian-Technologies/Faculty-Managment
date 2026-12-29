"use client";

import { studentStatusLabel } from "@/lib/students/statusLabel";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, ChevronsUpDown, GraduationCap, Users, Upload, FileSpreadsheet, AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from "@/components/ui/command";
import { EmptyState } from "@/components/shared/EmptyState";
import { CardSkeleton } from "@/components/shared/SkeletonLoader";
import { toast } from "@/hooks/useToast";
import { yearOrdinalLabel } from "@/lib/college/academicYears";
import { sectionParityGap, describeSectionParityGap, isSharedYearSection } from "@/lib/college/sectionParity";
import { parseExcelFile, parseCSV, matchHeaders, getUnmatchedHeaders, readFileAsText } from "@/lib/utils/csv";
import { cn } from "@/lib/utils";
import type { AcademicYear, Course, Department, Section, StudentRecord } from "@/types";

const GRADUATE = "GRADUATE" as const;

// A section's searchable text - department, section name, numeric/ordinal
// year, and batch - so typing any of "ECE", "Section A", "1st year", "2026"
// or "2026-2030" narrows the list live, with no separate search button.
function sectionSearchText(s: Section): string {
  return [s.department, s.name, `section ${s.name}`, String(s.year), yearOrdinalLabel(s.year), s.batch]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function matchesSectionQuery(s: Section, query: string): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = sectionSearchText(s);
  return terms.every((term) => haystack.includes(term));
}

// Searchable section picker (Popover + Command) used for the source section
// and every target-section choice below - a plain Select doesn't support
// typing to filter, and with dozens of sections across departments/years/
// batches, scrolling a flat dropdown doesn't scale.
function SectionCombobox({
  sections,
  value,
  onValueChange,
  placeholder,
  formatLabel,
  emptyText = "No matching section.",
  disabled,
  className,
}: {
  sections: Section[];
  value: string;
  onValueChange: (id: string) => void;
  placeholder: string;
  formatLabel: (s: Section) => string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = sections.find((s) => s.id === value) ?? null;
  const filtered = useMemo(() => sections.filter((s) => matchesSectionQuery(s, search)), [sections, search]);

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSearch(""); }}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn("w-full justify-between font-normal", className)}
        >
          <span className={cn("truncate text-left", !selected && "text-muted-foreground")}>
            {selected ? formatLabel(selected) : placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search by section, department, year or batch..." value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>{emptyText}</CommandEmpty>
            <CommandGroup>
              {filtered.map((s) => (
                <CommandItem key={s.id} value={s.id} onSelect={() => { onValueChange(s.id); setOpen(false); setSearch(""); }}>
                  <Check className={cn("mr-2 h-4 w-4", value === s.id ? "opacity-100" : "opacity-0")} />
                  {formatLabel(s)}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// Allotment-file columns - a counseling/branch-allotment export can drive the
// same per-student target selection the manual table below sets by hand.
const ALLOTMENT_COLUMNS = [
  { key: "rollNumber", label: "Regd. No", required: true, aliases: ["Roll Number", "Roll No", "Roll No.", "Roll Num"] },
  { key: "department", label: "Department", required: true, aliases: ["Dept", "Branch", "Target Department", "Allotted Branch", "Allotted Department"] },
  { key: "section", label: "Section", required: true, aliases: ["Target Section"] },
];

type AllotmentSummary = { matched: number; unmatched: { rollNumber: string; reason: string }[] };

// Shared between the standalone /principal/promotions route (own PageHeader)
// and the "Promotion" sub-tab of the Students page (showHeader=false there,
// since the parent Students page already renders one header for all tabs).
export function StudentPromotionsPanel({ showHeader = true }: { showHeader?: boolean } = {}) {
  const [sections, setSections] = useState<Section[]>([]);
  const [openYears, setOpenYears] = useState<AcademicYear[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [isLoadingContext, setIsLoadingContext] = useState(true);

  const [sourceSectionId, setSourceSectionId] = useState<string>("");
  const [roster, setRoster] = useState<StudentRecord[]>([]);
  const [isLoadingRoster, setIsLoadingRoster] = useState(false);

  const [targetSections, setTargetSections] = useState<Section[]>([]);
  const [defaultTarget, setDefaultTarget] = useState<string>(""); // section id, or GRADUATE
  const [rowTargets, setRowTargets] = useState<Record<string, string>>({}); // studentId -> section id | GRADUATE
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Students the last run did not move, with why.
  const [notUpdated, setNotUpdated] = useState<{ id: string; name: string; reason: string }[]>([]);

  const allotmentFileRef = useRef<HTMLInputElement>(null);
  const [allotmentError, setAllotmentError] = useState("");
  const [allotmentSummary, setAllotmentSummary] = useState<AllotmentSummary | null>(null);
  // Only for the parity rule below - which department actually runs a given
  // (branch, year). Nothing here reads or writes a student.
  const [departments, setDepartments] = useState<Department[]>([]);

  useEffect(() => {
    setIsLoadingContext(true);
    Promise.all([
      fetch("/api/college/sections").then((r) => r.json() as Promise<{ sections: Section[] }>).then((d) => d.sections ?? []),
      fetch("/api/college/academic-years").then((r) => r.json() as Promise<{ academicYears: AcademicYear[] }>).then((d) => (d.academicYears ?? []).filter((y) => y.isActive)),
      fetch("/api/college/courses").then((r) => r.json() as Promise<{ courses: Course[] }>).then((d) => d.courses ?? []),
      fetchDepartments().then((r) => r.json() as Promise<{ departments?: Department[] }>).then((d) => d.departments ?? []).catch(() => []),
    ])
      .then(([sections, years, courses, departments]) => {
        setSections(sections);
        setOpenYears(years);
        setCourses(courses);
        setDepartments(departments);
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load sections" }))
      .finally(() => setIsLoadingContext(false));
  }, []);

  const sortedSections = useMemo(
    () => sections.slice().sort((a, b) => a.year - b.year || a.department.localeCompare(b.department) || a.name.localeCompare(b.name)),
    [sections]
  );
  const sourceSection = sections.find((s) => s.id === sourceSectionId) ?? null;
  const sourceCourse = sourceSection ? courses.find((c) => c.id === sourceSection.courseId) ?? null : null;
  // Whether a section's cohort graduates (rather than moves up a year) is
  // this course's own duration, not the college-wide highest open academic
  // year - a 4-year B.Tech section must graduate at year 4 even if some other
  // course on campus (e.g. a 5-year Pharm.D) keeps year 5 "open" college-wide.
  // Falls back to the college-wide highest open year only if the section's course
  // can't be resolved (e.g. deleted course). With neither, the last year is unknown
  // and nothing is treated as final - never an assumed 4-year course.
  const maxActiveYear = openYears.length > 0 ? Math.max(...openYears.map((y) => y.yearNumber)) : undefined;
  const lastYear = sourceCourse?.durationYears ?? maxActiveYear;
  const nextYear = sourceSection ? sourceSection.year + 1 : null;
  const isFinalYear = sourceSection && lastYear != null ? sourceSection.year >= lastYear : false;

  // A cohort can only move up when the next year has exactly the same sections
  // (same course + department) - otherwise a section has nowhere to go, or an
  // extra one is left empty. Shared-first-year feeder sections are exempt.
  const parityNote = useMemo(() => {
    if (!sourceSection || isFinalYear) return "";
    const catalogId = courses.find((c) => c.id === sourceSection.courseId)?.catalogId;
    if (isSharedYearSection(sourceSection, departments, catalogId)) return "";
    const gap = sectionParityGap(sections, sourceSection.department, sourceSection.courseId, sourceSection.year, sourceSection.year + 1);
    return gap.missing.length || gap.extra.length ? describeSectionParityGap(gap, sourceSection.year, sourceSection.year + 1) : "";
  }, [sections, sourceSection, isFinalYear, departments, courses]);

  useEffect(() => {
    if (!sourceSection) {
      setRoster([]);
      return;
    }
    setIsLoadingRoster(true);
    fetch(`/api/college/students?section=${encodeURIComponent(sourceSection.name)}&year=${sourceSection.year}`)
      .then((r) => r.json() as Promise<{ students: StudentRecord[] }>)
      .then((d) => {
        // The students API scopes by section NAME + year only; narrow to this
        // exact section's department client-side since section names aren't
        // unique across departments. A shared-first-year student in this
        // section stays filed under their common department until promotion,
        // with secondaryDepartment naming this section's real branch instead
        // (see students/[id] PATCH) - match either, or the roster for a
        // shared-year section would come up empty.
        const filtered = (d.students ?? []).filter(
          (s) => s.department === sourceSection.department || s.secondaryDepartment === sourceSection.department
        );
        setRoster(filtered);
        const initialSelected: Record<string, boolean> = {};
        for (const s of filtered) initialSelected[s.id] = s.status === "REGULAR";
        setSelected(initialSelected);
        setRowTargets({});
        setAllotmentSummary(null);
        setAllotmentError("");
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load roster" }))
      .finally(() => setIsLoadingRoster(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceSectionId]);

  useEffect(() => {
    if (!sourceSection || isFinalYear) {
      setTargetSections([]);
      setDefaultTarget(GRADUATE);
      return;
    }
    fetch(`/api/college/sections?year=${nextYear}`)
      .then((r) => r.json() as Promise<{ sections: Section[] }>)
      .then((d) => setTargetSections(d.sections ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load target sections" }));
    setDefaultTarget("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceSectionId, isFinalYear]);

  // Auto-fill targets for students who pre-registered a core branch while
  // sitting under a different (e.g. Basic Science) primary department -
  // secondaryDepartment already names where they're headed, so there's no
  // need to make anyone pick it by hand or upload a file for these rows.
  // Only fills targets that are still empty, so it never overwrites a manual
  // pick or a prior allotment-file match.
  useEffect(() => {
    if (roster.length === 0 || targetSections.length === 0) return;

    const newTargets: Record<string, string> = {};
    const newSelected: Record<string, boolean> = {};

    for (const s of roster) {
      if (rowTargets[s.id]) continue;
      if (s.status !== "REGULAR") continue;
      if (!s.secondaryDepartment) continue;
      const matches = targetSections.filter(
        (t) => t.department.trim().toLowerCase() === s.secondaryDepartment!.trim().toLowerCase()
      );
      // Only auto-fill when unambiguous - if the registered department has
      // multiple next-year sections, leave it for the manual dropdown or an
      // allotment file that names the specific section.
      if (matches.length === 1) {
        newTargets[s.id] = matches[0].id;
        newSelected[s.id] = true;
      }
    }

    if (Object.keys(newTargets).length > 0) {
      setRowTargets((prev) => ({ ...prev, ...newTargets }));
      setSelected((prev) => ({ ...prev, ...newSelected }));
      const n = Object.keys(newTargets).length;
      toast({ variant: "success", title: `${n} student target${n !== 1 ? "s" : ""} auto-filled from their registered department` });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roster, targetSections]);

  function applyDefaultToAll(target: string) {
    setDefaultTarget(target);
    const next: Record<string, string> = {};
    for (const s of roster) next[s.id] = target;
    setRowTargets(next);
  }

  async function handleAllotmentFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setAllotmentError("");
    setAllotmentSummary(null);

    const name = file.name.toLowerCase();
    const isExcel = name.endsWith(".xlsx");
    if (name.endsWith(".xls")) {
      setAllotmentError("Legacy .xls files aren't supported - re-save as .xlsx or .csv and try again.");
      e.target.value = "";
      return;
    }

    try {
      const parsed = isExcel ? await parseExcelFile(file) : parseCSV(await readFileAsText(file));
      if (parsed.length < 2) { setAllotmentError("File must have a header row and at least one data row."); return; }

      const headers = parsed[0].map((h) => h.trim());
      const keyMap = matchHeaders(headers, ALLOTMENT_COLUMNS);
      if (Object.keys(keyMap).length < 2) {
        setAllotmentError('Couldn\'t match the header row - make sure it has "Regd. No", "Department", and "Section" columns.');
        return;
      }
      const unmatchedHeaders = getUnmatchedHeaders(headers, keyMap);
      if (unmatchedHeaders.length > 0) {
        setAllotmentError(`These column(s) don't match any template column, so nothing was imported: ${unmatchedHeaders.map((h) => `"${h}"`).join(", ")}. Rename them to match the template or remove them, then re-upload.`);
        return;
      }

      const dataRows = parsed.slice(1).map((cells) => {
        const row: Record<string, string> = {};
        cells.forEach((val, i) => { if (keyMap[i]) row[keyMap[i]] = val; });
        return row;
      }).filter((r) => Object.values(r).some((v) => v.trim()));

      if (dataRows.length === 0) {
        setAllotmentError("No data rows found after the header.");
        return;
      }

      const rosterByRoll = new Map(roster.map((s) => [s.rollNumber.trim().toLowerCase(), s]));
      const targetByKey = new Map(
        targetSections.map((s) => [`${s.department.trim().toLowerCase()}::${s.name.trim().toLowerCase()}`, s])
      );

      let matchedCount = 0;
      const unmatched: { rollNumber: string; reason: string }[] = [];
      const newTargets: Record<string, string> = {};
      const newSelected: Record<string, boolean> = {};

      for (const row of dataRows) {
        const roll = (row.rollNumber ?? "").trim();
        if (!roll) continue;

        const student = rosterByRoll.get(roll.toLowerCase());
        if (!student) { unmatched.push({ rollNumber: roll, reason: "Regd. No not found in this section's roster" }); continue; }
        if (student.status !== "REGULAR") { unmatched.push({ rollNumber: roll, reason: "Student is not REGULAR status" }); continue; }

        const targetKey = `${(row.department ?? "").trim().toLowerCase()}::${(row.section ?? "").trim().toLowerCase()}`;
        const target = targetByKey.get(targetKey);
        if (!target) {
          unmatched.push({
            rollNumber: roll,
            reason: `No "${row.department || "?"} - Section ${row.section || "?"}" section found for ${nextYear != null ? yearOrdinalLabel(nextYear) : "next year"}`,
          });
          continue;
        }

        newTargets[student.id] = target.id;
        newSelected[student.id] = true;
        matchedCount++;
      }

      setRowTargets((prev) => ({ ...prev, ...newTargets }));
      setSelected((prev) => ({ ...prev, ...newSelected }));
      setAllotmentSummary({ matched: matchedCount, unmatched });
      if (matchedCount > 0) {
        toast({ variant: "success", title: `${matchedCount} student target${matchedCount !== 1 ? "s" : ""} filled in from the allotment file` });
      }
    } catch {
      setAllotmentError(isExcel ? "Unable to parse the Excel file. Ensure it is a valid, uncorrupted .xlsx file." : "Unable to parse the file. Ensure it is a valid CSV.");
    } finally {
      e.target.value = "";
    }
  }

  function targetLabel(sectionId: string): string {
    const sec = targetSections.find((s) => s.id === sectionId);
    return sec ? `${sec.department} - Section ${sec.name}` : sectionId;
  }

  const regularCount = roster.filter((s) => s.status === "REGULAR").length;
  const selectedCount = useMemo(() => roster.filter((s) => selected[s.id]).length, [roster, selected]);

  async function handleSubmit() {
    const toPromote = roster.filter((s) => selected[s.id] && s.status === "REGULAR");
    if (toPromote.length === 0) {
      toast({ variant: "destructive", title: "Select at least one student" });
      return;
    }
    // Final year has no per-student target to fill in - every row shows the
    // same static "Graduate" label instead of a Select (see the table below),
    // so rowTargets is never populated for these rows. Only non-final-year
    // rows need the per-student check.
    if (!isFinalYear && toPromote.some((s) => !rowTargets[s.id])) {
      toast({ variant: "destructive", title: "Every selected student needs a target (or Graduate)" });
      return;
    }

    setIsSubmitting(true);
    setNotUpdated([]);
    try {
      const groups: Record<string, string[]> = {};
      for (const s of toPromote) {
        const target = isFinalYear ? GRADUATE : rowTargets[s.id];
        (groups[target] ??= []).push(s.id);
      }

      type Outcome = { id: string; name: string; reason: string };
      const nameOf = new Map(toPromote.map((s) => [s.id, s.name]));
      let updated = 0;
      const missed: Outcome[] = [];
      await Promise.all(
        Object.entries(groups).map(async ([target, studentIds]) => {
          let data: { error?: string; updatedCount?: number; failed?: Outcome[]; skippedReasons?: Outcome[] } = {};
          try {
            const res = await fetch("/api/college/students/promote", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(
                target === GRADUATE
                  ? { studentIds, action: "GRADUATE", sourceSectionId: sourceSection!.id }
                  : { studentIds, action: "PROMOTE", targetSectionId: target, sourceSectionId: sourceSection!.id }
              ),
            });
            data = await res.json() as typeof data;
          } catch {
            data = { error: "no answer from the server" };
          }
          updated += data.updatedCount ?? 0;
          const named = [...(data.failed ?? []), ...(data.skippedReasons ?? [])];
          if (named.length === 0 && data.updatedCount === undefined) {
            named.push(...studentIds.map((id) => ({ id, name: "", reason: data.error ?? "the save did not complete" })));
          }
          missed.push(...named.map((o) => ({ ...o, name: o.name || nameOf.get(o.id) || o.id })));
        })
      );

      setNotUpdated(missed);
      if (missed.length > 0) {
        toast({ variant: "destructive", title: `${updated} student(s) updated, ${missed.length} not updated` });
      } else {
        toast({ variant: "success", title: `${updated} student(s) updated` });
      }

      // Reload roster for this section (promoted students will now be gone)
      const refreshed = await fetch(`/api/college/students?section=${encodeURIComponent(sourceSection!.name)}&year=${sourceSection!.year}`)
        .then((r) => r.json() as Promise<{ students: StudentRecord[] }>);
      setRoster((refreshed.students ?? []).filter(
        (s) => s.department === sourceSection!.department || s.secondaryDepartment === sourceSection!.department
      ));
    } catch {
      toast({ variant: "destructive", title: "Network error try again" });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {showHeader && (
        <PageHeader
          title="Student Promotion"
          description="Promote a cohort to the next year by section, with individual changes for students moving to a different department."
        />
      )}

      <Card>
        <CardContent className="p-5 space-y-2">
          <label className="text-sm font-medium">Source Section</label>
          <SectionCombobox
            sections={sortedSections}
            value={sourceSectionId}
            onValueChange={setSourceSectionId}
            disabled={isLoadingContext}
            placeholder="Choose the section/cohort to promote"
            className="max-w-md"
            formatLabel={(s) => `${s.department || "(no department)"} - Section ${s.name} · ${yearOrdinalLabel(s.year)} (${s.batch})`}
          />
        </CardContent>
      </Card>

      {notUpdated.length > 0 && (
        <Card>
          <CardContent className="p-4 space-y-2">
            <p className="text-sm font-medium">Students Not Updated ({notUpdated.length})</p>
            <div className="divide-y rounded-md border max-h-40 overflow-y-auto">
              {notUpdated.map((o) => (
                <div key={o.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                  <span>{o.name}</span>
                  <span className="text-destructive">{o.reason}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {sourceSection && (
        <>
          {/* Informational. Differing names never block a promotion - every
              student carries an explicit target. */}
          {parityNote && (
            <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{parityNote}</span>
            </div>
          )}
          <Card>
            <CardContent className="p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <ArrowRight className="h-4 w-4" />
                {isFinalYear ? (
                  <span>This is the final year offered - students will be marked <strong>Graduated</strong>.</span>
                ) : (
                  <span>Default target for {nextYear != null ? yearOrdinalLabel(nextYear) : ""}:</span>
                )}
              </div>
              {!isFinalYear && (
                <SectionCombobox
                  sections={targetSections}
                  value={defaultTarget}
                  onValueChange={applyDefaultToAll}
                  disabled={targetSections.length === 0}
                  placeholder="Select a default target section"
                  emptyText={`No sections exist yet for ${nextYear != null ? yearOrdinalLabel(nextYear) : "next year"}`}
                  className="max-w-md"
                  formatLabel={(s) => `${s.department || "(no department)"} - Section ${s.name}`}
                />
              )}
            </CardContent>
          </Card>

          {!isFinalYear && (
            <Card>
              <CardContent className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <p className="text-sm font-medium">Or upload an allotment file</p>
                    <p className="text-xs text-muted-foreground mt-0.5">A file with Regd. No, Department and Section columns (for example, a counselling or branch allotment export) fills in each student&apos;s target below. Use it for cohorts moving into several departments at once, such as first-year students under a common department (for example, Basic Sciences) moving to their allotted branch.</p>
                  </div>
                  <input ref={allotmentFileRef} type="file" accept=".csv,.xlsx" className="hidden" onChange={(e) => void handleAllotmentFile(e)} />
                  <Button variant="outline" size="sm" onClick={() => allotmentFileRef.current?.click()} className="shrink-0">
                    <Upload className="h-4 w-4 mr-1.5" />
                    Upload File
                  </Button>
                </div>

                {allotmentError && (
                  <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    {allotmentError}
                  </div>
                )}

                {allotmentSummary && (
                  <div className="space-y-2">
                    <p className="text-sm flex items-center gap-1.5">
                      <FileSpreadsheet className="h-4 w-4 text-muted-foreground" />
                      <strong>{allotmentSummary.matched}</strong> target{allotmentSummary.matched !== 1 ? "s" : ""} filled in
                      {allotmentSummary.unmatched.length > 0 && (
                        <span className="text-muted-foreground"> · {allotmentSummary.unmatched.length} row{allotmentSummary.unmatched.length !== 1 ? "s" : ""} skipped</span>
                      )}
                    </p>
                    {allotmentSummary.unmatched.length > 0 && (
                      <div className="rounded-lg border divide-y max-h-40 overflow-y-auto">
                        {allotmentSummary.unmatched.map((u, i) => (
                          <div key={i} className="flex items-center justify-between px-3 py-1.5 text-xs">
                            <span className="text-muted-foreground font-mono">{u.rollNumber}</span>
                            <span className="text-red-600">{u.reason}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm">
                  <Users className="h-4 w-4 text-muted-foreground" />
                  <span><strong>{regularCount}</strong> regular students · <strong>{selectedCount}</strong> selected</span>
                </div>
                <Button onClick={() => void handleSubmit()} loading={isSubmitting} disabled={selectedCount === 0}>
                  <GraduationCap className="h-4 w-4 mr-2" />
                  {isFinalYear ? "Graduate Selected" : "Promote Selected"}
                </Button>
              </div>

              {isLoadingRoster ? (
                <div className="space-y-2">{[1, 2, 3].map((i) => <CardSkeleton key={i} />)}</div>
              ) : roster.length === 0 ? (
                <EmptyState title="No students in this section" icon={<Users className="h-8 w-8" />} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50">
                      <tr>
                        <th className="px-3 py-2 text-left w-10" />
                        <th className="px-3 py-2 text-left font-medium text-muted-foreground">Regd. No.</th>
                        <th className="px-3 py-2 text-left font-medium text-muted-foreground">Name</th>
                        <th className="px-3 py-2 text-left font-medium text-muted-foreground">Status</th>
                        <th className="px-3 py-2 text-left font-medium text-muted-foreground">Target</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {roster.map((s) => (
                        <tr key={s.id} className={s.status !== "REGULAR" ? "opacity-50" : ""}>
                          <td className="px-3 py-2">
                            <Checkbox
                              checked={!!selected[s.id]}
                              disabled={s.status !== "REGULAR"}
                              onCheckedChange={(checked) => setSelected((prev) => ({ ...prev, [s.id]: !!checked }))}
                            />
                          </td>
                          <td className="px-3 py-2 font-mono">{s.rollNumber}</td>
                          <td className="px-3 py-2">{s.name}</td>
                          <td className="px-3 py-2">
                            <Badge variant={s.status === "REGULAR" ? "default" : "secondary"} className="text-xs">
                              {studentStatusLabel(s)}
                            </Badge>
                          </td>
                          <td className="px-3 py-2">
                            {isFinalYear ? (
                              <span className="text-xs text-muted-foreground">Graduate</span>
                            ) : (
                              <SectionCombobox
                                sections={targetSections}
                                value={rowTargets[s.id] ?? ""}
                                onValueChange={(v) => setRowTargets((prev) => ({ ...prev, [s.id]: v }))}
                                disabled={s.status !== "REGULAR"}
                                placeholder="Select target section"
                                className="h-8 w-56 text-xs"
                                formatLabel={(sec) => targetLabel(sec.id)}
                              />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
