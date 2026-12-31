"use client";

import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DepartmentPickSelect } from "@/components/shared/DepartmentPickSelect";
import { MentorFilterSelect, type MentorOptions } from "@/components/students/MentorFilterSelect";
import type { DepartmentPickOption } from "@/lib/departments/departmentPickTree";
import { UNASSIGNED_SECTION } from "@/lib/students/sectionFilter";
import { yearOptionLabel } from "@/lib/academic/format";

/** The College Office student list's search and filters. Editing them reads nothing; Load applies them. */
export function StudentListFilterBar({
  search, setSearch, handleLoad, courseFilter, onCourseFilterChange, courseNames, yearFilter, onYearFilterChange,
  yearFilterOptions, deptPick, onDeptPickChange, departmentPickOptions, sectionFilter, setSectionPick, sectionOptions,
  studentTypeFilter, onStudentTypeFilterChange, mentorFilter, onMentorChange, mentorOptions, mentorName, isFetching,
  loaded, rollFrom, setRollFrom, rollTo, setRollTo, filtersDirty,
}: {
  search: string; setSearch: (v: string) => void; handleLoad: () => void;
  courseFilter: string; onCourseFilterChange: (v: string) => void; courseNames: string[];
  yearFilter: string; onYearFilterChange: (v: string) => void; yearFilterOptions: number[];
  deptPick: string; onDeptPickChange: (v: string) => void; departmentPickOptions: DepartmentPickOption[];
  sectionFilter: string; setSectionPick: (v: string) => void; sectionOptions: string[];
  studentTypeFilter: string; onStudentTypeFilterChange: (v: string) => void;
  mentorFilter: string; onMentorChange: (value: string, name: string) => void; mentorOptions: MentorOptions | null; mentorName: string;
  isFetching: boolean; loaded: boolean;
  rollFrom: string; setRollFrom: (v: string) => void; rollTo: string; setRollTo: (v: string) => void; filtersDirty: boolean;
}) {
  return (
    <div className="space-y-3">
      {/* Filters - editing any of these reads nothing; Load applies them. */}
      <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleLoad(); }}
            placeholder="Search by name, Regd. No or email"
          aria-label="Search students"
          className="pl-9"
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Select value={courseFilter} onValueChange={onCourseFilterChange}>
          <SelectTrigger className="min-w-44 flex-1"><SelectValue placeholder="All Courses" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Courses</SelectItem>
            {courseNames.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={yearFilter} onValueChange={onYearFilterChange}>
          <SelectTrigger className="min-w-32 flex-1"><SelectValue placeholder="All Years" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Years</SelectItem>
            {yearFilterOptions.map((y) => <SelectItem key={y} value={String(y)}>{yearOptionLabel(y)}</SelectItem>)}
          </SelectContent>
        </Select>
        <DepartmentPickSelect value={deptPick} onChange={onDeptPickChange} options={departmentPickOptions} className="min-w-56 flex-1" />
        <Select value={sectionFilter} onValueChange={setSectionPick}>
          <SelectTrigger className="min-w-36 flex-1"><SelectValue placeholder="All Sections" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Sections</SelectItem>
            <SelectItem value={UNASSIGNED_SECTION}>Unassigned</SelectItem>
            {sectionOptions.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={studentTypeFilter} onValueChange={onStudentTypeFilterChange}>
          <SelectTrigger className="min-w-40 flex-1" aria-label="Student Type"><SelectValue placeholder="All student types" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All student types</SelectItem>
            <SelectItem value="Regular">Regular</SelectItem>
            <SelectItem value="Lateral">Lateral</SelectItem>
            <SelectItem value="Detained">Detained</SelectItem>
            <SelectItem value="Discontinued">Discontinued</SelectItem>
          </SelectContent>
        </Select>
        <MentorFilterSelect value={mentorFilter} onChange={onMentorChange} options={mentorOptions} pickedName={mentorName} className="min-w-44 flex-1" />
        <Button onClick={handleLoad} loading={isFetching}>
          <Search className="h-4 w-4 mr-2" />{loaded ? "Reload" : "Load"}
        </Button>
      </div>

      {/* Regd. No range - one more filter, applied by Load like the rest.
          Inclusive, compared upper-cased; leave one end blank for "from here
          on" / "up to here". */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground shrink-0">Regd. No. range:</span>
        <Input
          placeholder="From Regd. No."
          value={rollFrom}
          onChange={(e) => setRollFrom(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") handleLoad(); }}
          className="h-9 w-40"
          autoComplete="off"
        />
        <span className="text-xs text-muted-foreground">to</span>
        <Input
          placeholder="To Regd. No."
          value={rollTo}
          onChange={(e) => setRollTo(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") handleLoad(); }}
          className="h-9 w-40"
          autoComplete="off"
        />
        {(rollFrom || rollTo) && (
          <Button variant="ghost" size="sm" onClick={() => { setRollFrom(""); setRollTo(""); }}>Clear range</Button>
        )}
        {filtersDirty && (
          <span className="text-xs text-amber-600 sm:ml-auto">Filters changed - press Reload to apply.</span>
        )}
      </div>
    </div>
  );
}
