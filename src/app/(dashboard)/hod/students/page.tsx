"use client";

import { Suspense, useCallback, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Download, Users } from "lucide-react";
import { ExportStudentsDialog } from "@/components/students/ExportStudentsDialog";
import { StudentsPageHeader } from "@/components/students/StudentsPageHeader";
import { Pagination } from "@/components/shared/Pagination";
import { EmptyState } from "@/components/shared/EmptyState";
import { TableSkeleton } from "@/components/shared/SkeletonLoader";
import { Button } from "@/components/ui/button";
import { StudentStrengthDashboard } from "@/components/students/StudentStrengthDashboard";
import { StudentsViewTabs } from "@/components/students/StudentsViewTabs";
import { LabBatchesBoard } from "@/components/students/LabBatchesBoard";
import { SemesterPromotionPanel } from "@/components/students/SemesterPromotionPanel";
import { DetainedRegister } from "@/components/students/lifecycle/DetainedRegister";
import { EditStudentDialog } from "@/components/students/hod/EditStudentDialog";
import { AssignStudentDialog } from "@/components/students/hod/AssignStudentDialog";
import { StudentQuickPanel, StudentsOverview, type OverviewStudent } from "@/components/students/hod/StudentsOverview";
import { AllocationBar, FreshmanViewSwitch } from "@/components/students/hod/AllocationBar";
import { BulkMoveDialog } from "@/components/students/hod/BulkMoveDialog";
import { DistributeDialog } from "@/components/students/hod/DistributeDialog";
import { HodListToolbar } from "@/components/students/hod/HodListToolbar";
import { HodStudentTable } from "@/components/students/hod/HodStudentTable";
import { studentColumns } from "@/components/students/hod/studentColumns";
import { HOD_VIEWS, matchesPickers, overviewQueryOf, type HodView } from "@/components/students/hod/listFilters";
import { useBulkAssign } from "@/components/students/hod/useBulkAssign";
import { useDistribution } from "@/components/students/hod/useDistribution";
import { useHodFilterOptions } from "@/components/students/hod/useHodFilterOptions";
import { useListScroll } from "@/hooks/useListScroll";
import { useHodStudentList } from "@/components/students/hod/useHodStudentList";
import { useStudentEditing } from "@/components/students/hod/useStudentEditing";
import type { StudentRow } from "@/components/students/hod/types";
import { parseHodStudentsListState, withHodStudentsBack } from "@/lib/students/hodListReturn";

function HodStudentsContent() {
  const router = useRouter();
  // The list's state as the address bar describes it: what the list was showing
  // (filters, search, page, page size) when a student's profile was opened from
  // it, or when the page was refreshed. Read once, on arrival; the list then
  // mirrors its own state back into the URL (listUrl below).
  const searchParams = useSearchParams();
  // Opening the page (no saved list in the URL) loads every student of the HOD's departments straight away - the
  // list is paged on the server, so this reads one page, not the department.
  const [restored] = useState(() => {
    const s = parseHodStudentsListState(searchParams);
    return s.load ? s : { ...s, load: true };
  });
  const list = useHodStudentList(restored);
  const {
    students, total, unassignedTotal, page, pageSize, isFetching, search, onSearchChange, mentorFilter, setMentorFilter,
    mentorName, setMentorName, mentorOptions, entryFilter, setEntryFilter, applied, setApplied, hasLoaded, appliedView,
    metaDepartmentNames, exportOpen, setExportOpen, freshmanDeptOptions, sections, departments, courses, academicYears,
    isLoading, deptPick, setDeptPick, deptFilter, coreDeptFilter, courseFilter, setCourseFilter, yearFilter, setYearFilter,
    freshmanView, setFreshmanView, rollFrom, setRollFrom, rollTo, setRollTo, sectionsLoaded, loadSections,
    filterQuery, listUrl, showPage, filtersChanged, handleLoad, reload,
  } = list;
  // A list restored on an incoming (pre-registered) department opens on the Allocation view, where that picker lives.
  const [view, setView] = useState<(typeof HOD_VIEWS)[number]["key"]>(restored.freshmanView !== "none" ? "allocation" : "roster");
  const allocating = view === "allocation";
  // Overview (number cards, section cards, quick filters) and the per-student figures it brings for the table.
  const [overviewRows, setOverviewRows] = useState<Record<string, OverviewStudent> | null>(null);
  const [overviewFocus, setOverviewFocus] = useState(false);
  const [panelId, setPanelId] = useState<string | null>(null);
  const overviewQuery = useMemo(() => overviewQueryOf(applied), [applied]);
  // Back from a student's page: to the same place in the list (the cards above it must be in first).
  useListScroll(listUrl, hasLoaded && !isFetching && students.length > 0 && (allocating || appliedView !== "none" || overviewRows !== null));

  const {
    courseNames, departmentPickOptions, yearFilterOptions, deptFilterRollupNames, exportDepartments, exportCourses,
    onCourseFilterChange, onDeptPickChange,
  } = useHodFilterOptions({
    metaDepartmentNames, departments, courses, academicYears, students, deptFilter, courseFilter, yearFilter,
    setYearFilter, setCourseFilter, setDeptPick,
  });

  // Only departments the sub-HOD fully manages (primary sections) can be
  // distributed / sectioned - a genuinely cross-listed (secondary) section
  // belongs to someone else.
  const managedSections = useMemo(
    () => sections.filter((s) => s.accessLevel !== "secondary"),
    [sections]
  );
  // Every real branch owns its own Course document for a programme it runs
  // (see StudentRecord.courseId's doc-comment) - a shared-first-year
  // section's own courseId is picked ad hoc by whoever created it (some use
  // the common department's Course doc, some use the real branch's own -
  // both legitimate), so two sections of the EXACT SAME programme can easily
  // carry different courseId values without being a genuine course mismatch
  // at all. catalogId is the field that's actually shared across every
  // department's own copy - used below (Distribute and Assign) to recognize
  // that case instead of wrongly treating "different Course document" as
  // "different course" and hiding a real, correct section. Mirrors the
  // identical fix in distribute/route.ts and distribute-cohort/route.ts.
  const catalogIdByCourseId = useMemo(
    () => new Map(courses.map((c) => [c.id, c.catalogId])),
    [courses]
  );

  // The "Freshman's Department" view: students currently held by some OTHER
  // (Freshman's) department who are pre-registered toward one of THIS HOD's own
  // departments - accessLevel "secondary" (students/route.ts's own
  // secondaryQuery: secondaryDepartment matches one of this HOD's own/child
  // department names). View-only: they aren't this HOD's to edit/assign until
  // distributed/promoted into one of their own real sections - drives the
  // Freshman's Department selector below rather than being mixed into the
  // manageable roster. Which departments currently hold any such students
  // (freshmanDeptOptions) comes from hodMeta; the students themselves are the
  // same paged list as the roster, asked for with `incoming`.
  const isFreshmanView = freshmanView !== "none";

  const matchesFilters = useCallback(
    (s: StudentRow) => matchesPickers(s, { rollupNames: deptFilterRollupNames, core: coreDeptFilter, course: courseFilter, year: yearFilter }),
    [deptFilterRollupNames, coreDeptFilter, courseFilter, yearFilter]
  );
  const bulk = useBulkAssign({ filterQuery, matchesFilters, managedSections, departments, rollFrom, rollTo, reload });
  const distribution = useDistribution({ managedSections, departments, catalogIdByCourseId, clearSelection: bulk.clearSelection, reload });
  const editing = useStudentEditing({ managedSections, departments, catalogIdByCourseId, dropFromSelection: bulk.dropFromSelection, reload });
  const { openAssign, openEdit, editTarget, setEditTarget } = editing;

  const visibleColumns = studentColumns({
    students, selectedIds: bulk.selectedIds, setAllSelected: bulk.setAllSelected, toggleSelected: bulk.toggleSelected,
    overviewRows, allocating, isFreshmanView, openAssign, openEdit,
    onAttendance: (r) => router.push(withHodStudentsBack(`/hod/students/${r.id}/attendance?name=${encodeURIComponent(r.name)}`, listUrl)),
  });

  // Leaving Allocation: the incoming (pre-registered) list and any ticked students belong to it.
  function changeView(next: HodView) {
    // Coming back from a tab that changes students (lab batch, semester, detained / discontinued): read the list again.
    if ((next === "roster" || next === "allocation") && (view === "labBatches" || view === "promotion" || view === "detained")) {
      setApplied((prev) => prev && { ...prev, nonce: prev.nonce + 1 });
    }
    setView(next);
    if (next === "allocation") return;
    bulk.clearSelection();
    if (freshmanView !== "none") setFreshmanView("none");
  }

  // Search and filters, shown directly above the student list (below the number and section cards on Students).
  const listToolbar = (
    <HodListToolbar
      hasLoaded={hasLoaded} total={total} filtersChanged={filtersChanged} handleLoad={() => handleLoad()} isFetching={isFetching} isLoading={isLoading}
      search={search} onSearchChange={onSearchChange} isFreshmanView={isFreshmanView}
      courseFilter={courseFilter} onCourseFilterChange={onCourseFilterChange} courseNames={courseNames}
      deptPick={deptPick} onDeptPickChange={onDeptPickChange} departmentPickOptions={departmentPickOptions}
      yearFilter={yearFilter} setYearFilter={setYearFilter} yearFilterOptions={yearFilterOptions}
      entryFilter={entryFilter} setEntryFilter={setEntryFilter}
      mentorFilter={mentorFilter} onMentorChange={(v, n) => { setMentorFilter(v); setMentorName(n); }} mentorOptions={mentorOptions} mentorName={mentorName}
    />
  );

  // Same header - title, description and tab strip - for both views, so
  // switching tabs moves and resizes nothing; only the active pill changes.
  const studentsHeader = (
    <StudentsPageHeader
      title="Students Data"
      description={
        view === "labBatches"
          ? "Split the students of each section into lab batches for practicals."
          : view === "promotion"
          ? "Move students who finished a semester to the next one. Detained and discontinued students stay behind."
          : view === "detained"
          ? "Detain, discontinue or reinstate students."
          : undefined
      }
      tabs={<StudentsViewTabs tabs={HOD_VIEWS} value={view} onChange={changeView} />}
      actions={
        view === "roster" || view === "allocation" || view === "strength" ? (
          <>
            <Button variant="outline" size="sm" onClick={() => setExportOpen(true)}><Download className="mr-2 h-4 w-4" />Export</Button>
            <ExportStudentsDialog open={exportOpen} onOpenChange={setExportOpen} mode="hod" departments={exportDepartments} courses={exportCourses} mergeCourseColumn />
          </>
        ) : undefined
      }
    />
  );

  if (view === "labBatches" || view === "promotion" || view === "detained") {
    return (
      <div className="space-y-6">
        {studentsHeader}
        {view === "labBatches" ? <LabBatchesBoard showHeader={false} /> : view === "promotion" ? <SemesterPromotionPanel /> : <DetainedRegister />}
      </div>
    );
  }

  if (view === "strength") {
    return (
      <div className="space-y-6">
        {studentsHeader}
        <StudentStrengthDashboard />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {studentsHeader}

      {/* Distribute lives in the body, not the header, so the header above is
          identical to the Strength view's. */}
        {allocating && !isFreshmanView && (
        <div className="flex justify-end">
          <DistributeDialog distribution={distribution} courses={courses} ensureSections={() => { if (!sectionsLoaded.current) void loadSections(); }} />
        </div>
        )}

      {/* Freshman's Department view switch - only shown once there's actually
          someone pre-registered toward this HOD to view. Picking one swaps
          the table below to a read-only preview of just that department's
          held students; "My Students" returns to the normal, manageable
          roster. */}
      {allocating && freshmanDeptOptions.length > 0 && (
        <FreshmanViewSwitch freshmanView={freshmanView} setFreshmanView={setFreshmanView} freshmanDeptOptions={freshmanDeptOptions} />
      )}

      {allocating && !isFreshmanView && (
        <AllocationBar
          selectedStudents={bulk.selectedStudents} selectedFromSummary={bulk.selectedFromSummary} selectedPlacedCount={bulk.selectedPlacedCount}
          openBulk={bulk.openBulk} clearSelection={bulk.clearSelection} hasLoaded={hasLoaded} unassignedTotal={unassignedTotal}
          selectAllUnassigned={bulk.selectAllUnassigned} isSelecting={bulk.isSelecting}
          rollFrom={rollFrom} setRollFrom={setRollFrom} rollTo={rollTo} setRollTo={setRollTo}
          handleLoad={handleLoad} isFetching={isFetching} isLoading={isLoading} selectRollRange={bulk.selectRollRange} applied={applied}
        />
      )}

      {/* Same toolbar and table as before, but the rows are one server-side page
          (fetched on Load) rather than a download of the whole department. */}
      <div className="space-y-4">
        {!allocating && hasLoaded && overviewQuery !== null && appliedView === "none" && (
          // Keyed by the filters: a new filter starts from the full list (no quick filter / section picked).
          <StudentsOverview key={overviewQuery} query={overviewQuery} reloadKey={applied} onData={setOverviewRows} onFocusChange={setOverviewFocus} onOpen={setPanelId}
            beforeList={overviewFocus ? listToolbar : undefined} />
        )}
        {!(overviewFocus && !allocating && appliedView === "none") && listToolbar}


        {overviewFocus && !allocating && appliedView === "none" ? null : !hasLoaded ? (
          <div className="flex flex-col items-center justify-center rounded-xl border bg-card py-16 text-center">
            <Users className="h-10 w-10 text-muted-foreground mb-3" />
            <p className="text-base font-medium">No Students Loaded</p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">Set the filters above, then choose Load.</p>
          </div>
        ) : isFetching && students.length === 0 ? (
          <TableSkeleton rows={5} cols={visibleColumns.length} />
        ) : students.length === 0 ? (
          <EmptyState
            title={appliedView !== "none" ? "No incoming students here" : "No students yet"}
            description={
              appliedView !== "none"
                ? `No students are currently held by ${appliedView} and pre-registered to your department(s).`
                : "Once the College Office imports your branches' students, they show up here to be sectioned."
            }
          />
        ) : (
          <HodStudentTable
            students={students} visibleColumns={visibleColumns} isFetching={isFetching}
            onOpen={(id) => (isFreshmanView ? router.push(withHodStudentsBack(`/hod/students/${id}`, listUrl)) : setPanelId(id))}
          />
        )}

        <StudentQuickPanel
          showDownloadProfile
          key={panelId ?? "none"}
          studentId={panelId}
          info={panelId ? overviewRows?.[panelId] ?? null : null}
          onClose={() => setPanelId(null)}
          onOpenProfile={(id) => router.push(withHodStudentsBack(`/hod/students/${id}`, listUrl))}
          onOpenAttendance={(id) => router.push(withHodStudentsBack(`/hod/students/${id}/attendance?name=${encodeURIComponent(overviewRows?.[id]?.n ?? "")}`, listUrl))}
          onMove={(() => { const row = panelId ? students.find((r) => r.id === panelId) : undefined; return row ? () => { setPanelId(null); openAssign(row); } : undefined; })()}
        />

        {hasLoaded && total > 10 && !(overviewFocus && !allocating && appliedView === "none") && (
          <Pagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(p) => void showPage(p, pageSize)}
            onPageSizeChange={(size) => void showPage(1, size)}
            disabled={isFetching}
          />
        )}
      </div>

      <EditStudentDialog
        editTarget={editTarget} setEditTarget={setEditTarget}
        editRoll={editing.editRoll} setEditRoll={editing.setEditRoll}
        onStandingChanged={() => { if (editTarget) bulk.dropFromSelection(editTarget.id); setEditTarget(null); void reload(); }}
        editLabBatch={editing.editLabBatch} setEditLabBatch={editing.setEditLabBatch}
        editLabBatchSuggestions={editing.editLabBatchSuggestions}
        isSavingEdit={editing.isSavingEdit} handleSaveEdit={editing.handleSaveEdit}
      />

      <BulkMoveDialog bulk={bulk} />

      <AssignStudentDialog
        assignTarget={editing.assignTarget} setAssignTarget={editing.setAssignTarget}
        assignSectionId={editing.assignSectionId} setAssignSectionId={editing.setAssignSectionId}
        assignTargetSections={editing.assignTargetSections} assignSectionLabels={editing.assignSectionLabels}
        isAssigning={editing.isAssigning} isUnassigning={editing.isUnassigning}
        handleAssign={editing.handleAssign} handleUnassign={editing.handleUnassign}
      />
    </div>
  );
}

export default function HodStudentsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted-foreground animate-pulse">Loading students...</div>}>
      <HodStudentsContent />
    </Suspense>
  );
}
