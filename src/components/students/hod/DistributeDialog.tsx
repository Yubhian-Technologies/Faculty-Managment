"use client";

import { Shuffle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Course } from "@/types";
import type { useDistribution } from "./useDistribution";

export function DistributeDialog({ distribution, courses, ensureSections }: {
  distribution: ReturnType<typeof useDistribution>; courses: Course[]; ensureSections: () => void;
}) {
  const {
    distributeOpen, setDistributeOpen, loadCohort, isCohortLoading, distDept, setDistDept, distBranch, setDistBranch, distYear, setDistYear,
    distCourseId, setDistCourseId, distSectionIds, setDistSectionIds, isDistributing, distDepartments, distBranches, distYears,
    distTargetDept, distCohortCatalogIds, distCohortProgrammeOptions, effectiveDistCourseId, distTargetSections, distSectionLabels,
    unassignedCount, toggleDistSection, handleDistribute,
  } = distribution;
  return (
      <Dialog
        open={distributeOpen}
        onOpenChange={(open) => {
          setDistributeOpen(open);
          if (open) {
            // The cohort of unassigned students (and the sections to put
            // them in) is read now, not with the roster.
            void loadCohort();
            ensureSections();
          }
          if (!open) { setDistBranch(""); setDistCourseId(""); setDistSectionIds([]); }
        }}
      >
        <DialogTrigger asChild>
          <Button><Shuffle className="h-4 w-4 mr-2" />Distribute Unassigned</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Distribute Unassigned Students</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Every student in the sections you pick - unassigned plus already-sectioned - is sorted by
              surname (first word of their name) and split evenly across those sections, earliest surnames
              first. Re-running this can move a student who was already in one of the picked sections to
              another, so the whole group stays in surname order as new students are imported later.
              Sections you don&apos;t pick, and Regd. Nos, are left untouched.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Department</Label>
                <Select
                  value={distDept}
                  onValueChange={(v) => { setDistDept(v); setDistBranch(""); setDistYear(""); setDistCourseId(""); setDistSectionIds([]); }}
                  disabled={isCohortLoading}
                >
                  <SelectTrigger><SelectValue placeholder="Select branch" /></SelectTrigger>
                  <SelectContent>
                    {distDepartments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {/* Only a shared-first-year grouping department (e.g.
                  "BS-Mathematics") has branches here - its sections are
                  filed under the real branch (cse, IT, ...), never under
                  itself, so the branch has to be picked before sections
                  can be found at all. A plain department skips straight
                  to Year, unchanged from before. */}
              {distBranches.length > 0 ? (
                <div className="space-y-2">
                  <Label>Core Department</Label>
                  <Select
                    value={distBranch}
                    onValueChange={(v) => { setDistBranch(v); setDistYear(""); setDistCourseId(""); setDistSectionIds([]); }}
                  >
                    <SelectTrigger><SelectValue placeholder="Select branch" /></SelectTrigger>
                    <SelectContent>
                      {distBranches.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label>Year</Label>
                  <Select value={distYear} onValueChange={(v) => { setDistYear(v); setDistCourseId(""); setDistSectionIds([]); }} disabled={!distDept}>
                    <SelectTrigger><SelectValue placeholder="Select year" /></SelectTrigger>
                    <SelectContent>
                      {distYears.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {distBranches.length > 0 && (
              <div className="space-y-2">
                <Label>Year</Label>
                <Select
                  value={distYear}
                  onValueChange={(v) => { setDistYear(v); setDistCourseId(""); setDistSectionIds([]); }}
                  disabled={!distBranch}
                >
                  <SelectTrigger><SelectValue placeholder="Select year" /></SelectTrigger>
                  <SelectContent>
                    {distYears.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Only shown when this (department, branch, year) cohort
                itself has unassigned students declared for more than one
                genuinely different PROGRAMME - the common case (one
                programme, or none declared, even if spread across more
                than one Course document of that same programme - see
                catalogIdByCourseId's own doc-comment) skips straight to
                Target Sections. */}
            {distDept && (distBranches.length === 0 || distBranch) && distYear && distCohortCatalogIds.length > 1 && (
              <div className="space-y-2">
                <Label>Course</Label>
                <Select
                  value={distCourseId}
                  onValueChange={(v) => { setDistCourseId(v); setDistSectionIds([]); }}
                >
                  <SelectTrigger><SelectValue placeholder="Select course" /></SelectTrigger>
                  <SelectContent>
                    {distCohortProgrammeOptions.map((cid) => (
                      <SelectItem key={cid} value={cid}>{courses.find((c) => c.id === cid)?.name ?? cid}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">This department has unassigned students in more than one course. Choose the course to distribute.</p>
              </div>
            )}

            {distDept && (distBranches.length === 0 || distBranch) && distYear && (distCohortCatalogIds.length <= 1 || distCourseId) && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Target Sections</Label>
                  <span className="text-xs text-muted-foreground">{unassignedCount} unassigned to divide</span>
                </div>
                {distTargetSections.length > 0 ? (
                  <div className="flex flex-wrap gap-3 border rounded-md px-3 py-2">
                    {distTargetSections.map((s) => (
                      <label key={s.id} className="flex items-center gap-1.5 text-sm">
                        <Checkbox
                          checked={distSectionIds.includes(s.id)}
                          onCheckedChange={(checked) => toggleDistSection(s.id, !!checked)}
                        />
                        {distSectionLabels.get(s.id) ?? s.name}
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground border rounded-md px-3 py-2">
                    No sections for {distTargetDept} Year {distYear}
                    {effectiveDistCourseId ? ` (${courses.find((c) => c.id === effectiveDistCourseId)?.name ?? "this course"})` : ""}
                    {" "}yet - create them under Sections first.
                  </p>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDistributeOpen(false)}>Cancel</Button>
            <Button
              onClick={() => void handleDistribute()}
              loading={isDistributing}
              disabled={unassignedCount === 0 || distSectionIds.length === 0}
            >
              Distribute
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
  );
}
