"use client";

import { Search } from "lucide-react";
import { MentorFilterSelect, type MentorOptions } from "@/components/students/MentorFilterSelect";
import { DepartmentPickSelect } from "@/components/shared/DepartmentPickSelect";
import { Button } from "@/components/ui/button";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { yearOrdinalLabel } from "@/lib/college/academicYears";
import type { DepartmentPickOption } from "@/lib/departments/departmentPickTree";

/** Search and filters, shown directly above the student list. Editing them reads nothing; Load applies them. */
export function HodListToolbar({
  hasLoaded, total, filtersChanged, handleLoad, isFetching, isLoading, search, onSearchChange, isFreshmanView,
  courseFilter, onCourseFilterChange, courseNames, deptPick, onDeptPickChange, departmentPickOptions, yearFilter,
  setYearFilter, yearFilterOptions, entryFilter, setEntryFilter, mentorFilter, onMentorChange, mentorOptions, mentorName,
}: {
  hasLoaded: boolean; total: number; filtersChanged: boolean; handleLoad: () => void; isFetching: boolean; isLoading: boolean;
  search: string; onSearchChange: (v: string) => void; isFreshmanView: boolean;
  courseFilter: string; onCourseFilterChange: (v: string) => void; courseNames: string[];
  deptPick: string; onDeptPickChange: (v: string) => void; departmentPickOptions: DepartmentPickOption[];
  yearFilter: string; setYearFilter: (v: string) => void; yearFilterOptions: number[];
  entryFilter: string; setEntryFilter: (v: string) => void;
  mentorFilter: string; onMentorChange: (value: string, name: string) => void; mentorOptions: MentorOptions | null; mentorName: string;
}) {
  return (
    <FilterBar
      count={hasLoaded ? `${total} ${total === 1 ? "student" : "students"}${filtersChanged ? ". Filters changed, choose Apply Filters to update." : ""}` : undefined}
      actions={
        <Button type="button" onClick={() => handleLoad()} disabled={isFetching || isLoading} className="whitespace-nowrap">
          {isFetching ? "Loading…" : filtersChanged ? "Apply Filters" : hasLoaded ? "Refresh" : "Load"}
        </Button>
      }
    >
      <FilterField label="Search" className="sm:w-auto sm:min-w-56 sm:flex-1">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Regd. No or name"
            aria-label="Search students"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleLoad(); }}
            className="pl-9"
            autoComplete="off"
          />
        </div>
      </FilterField>
      {!isFreshmanView && (
        <>
          <FilterField label="Course" className="sm:w-auto sm:min-w-44 sm:flex-1">
            <Select value={courseFilter} onValueChange={onCourseFilterChange}>
              <SelectTrigger><SelectValue placeholder="All Courses" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Courses</SelectItem>
                {courseNames.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </FilterField>
          <FilterField label="Department" className="sm:w-auto sm:min-w-56 sm:flex-1">
            <DepartmentPickSelect value={deptPick} onChange={onDeptPickChange} options={departmentPickOptions} className="w-full" />
          </FilterField>
          <FilterField label="Year" className="sm:w-auto sm:min-w-32 sm:flex-1">
            <Select value={yearFilter} onValueChange={setYearFilter}>
              <SelectTrigger><SelectValue placeholder="All Years" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Years</SelectItem>
                {yearFilterOptions.map((y) => <SelectItem key={y} value={String(y)}>{yearOrdinalLabel(y)}</SelectItem>)}
              </SelectContent>
            </Select>
          </FilterField>
          <FilterField label="Student Type" className="sm:w-auto sm:min-w-40 sm:flex-1">
            <Select value={entryFilter} onValueChange={setEntryFilter}>
              <SelectTrigger aria-label="Student Type"><SelectValue placeholder="All Types" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Types</SelectItem>
                <SelectItem value="regular">Regular</SelectItem>
                <SelectItem value="lateral">Lateral</SelectItem>
              </SelectContent>
            </Select>
          </FilterField>
          <FilterField label="Mentor" className="sm:w-auto sm:min-w-44 sm:flex-1">
            <MentorFilterSelect value={mentorFilter} onChange={onMentorChange} options={mentorOptions} pickedName={mentorName} className="w-full" />
          </FilterField>
        </>
      )}
    </FilterBar>
  );
}
