"use client";

import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DepartmentPickSelect } from "@/components/shared/DepartmentPickSelect";
import { MentorFilterSelect, type MentorOptions } from "@/components/students/MentorFilterSelect";
import type { buildDepartmentPickOptions } from "@/lib/departments/departmentPickTree";
import { UNASSIGNED_SECTION } from "@/lib/students/sectionFilter";

function ordinalYear(year: number) {
  const suffix = year === 1 ? "st" : year === 2 ? "nd" : year === 3 ? "rd" : "th";
  return `${year}${suffix} Year`;
}

/** Search and filters of the Principal / VP students list. Draft values only: nothing is read until Load. */
export function PrincipalFilterBar({
  search, onSearchChange, courseFilter, onCourseFilterChange, courseNames, yearFilter, onYearFilterChange, yearFilterOptions,
  deptPick, onDeptPickChange, departmentPickOptions, sectionFilter, onSectionChange, sectionOptions, typeFilter, onTypeChange,
  mentorFilter, onMentorChange, mentorOptions, mentorName, handleLoad, isFetching, disabled, hasLoaded, filtersChanged,
}: {
  search: string; onSearchChange: (value: string) => void;
  courseFilter: string; onCourseFilterChange: (value: string) => void; courseNames: string[];
  yearFilter: string; onYearFilterChange: (value: string) => void; yearFilterOptions: number[];
  deptPick: string; onDeptPickChange: (value: string) => void; departmentPickOptions: ReturnType<typeof buildDepartmentPickOptions>;
  sectionFilter: string; onSectionChange: (value: string) => void; sectionOptions: string[];
  typeFilter: string; onTypeChange: (value: string) => void;
  mentorFilter: string; onMentorChange: (value: string, name: string) => void; mentorOptions: MentorOptions | null; mentorName: string;
  handleLoad: () => void; isFetching: boolean; disabled: boolean; hasLoaded: boolean; filtersChanged: boolean;
}) {
  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              handleLoad();
            }
          }}
          placeholder="Search by name, Regd. No or email"
          aria-label="Search students"
          className="pl-9"
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Select value={courseFilter} onValueChange={onCourseFilterChange}>
          <SelectTrigger className="min-w-44 flex-1"><SelectValue placeholder="All courses" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All courses</SelectItem>
            {courseNames.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={yearFilter} onValueChange={onYearFilterChange}>
          <SelectTrigger className="min-w-32 flex-1"><SelectValue placeholder="All years" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All years</SelectItem>
            {yearFilterOptions.map((y) => <SelectItem key={y} value={String(y)}>{ordinalYear(y)}</SelectItem>)}
          </SelectContent>
        </Select>
        <DepartmentPickSelect value={deptPick} onChange={onDeptPickChange} options={departmentPickOptions} className="min-w-56 flex-1" />
        <Select value={sectionFilter} onValueChange={onSectionChange}>
          <SelectTrigger className="min-w-36 flex-1"><SelectValue placeholder="All sections" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sections</SelectItem>
            <SelectItem value={UNASSIGNED_SECTION}>Unassigned</SelectItem>
            {sectionOptions.map((s) => <SelectItem key={s} value={s}>Section {s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={onTypeChange}>
          <SelectTrigger className="min-w-40 flex-1" aria-label="Student Type"><SelectValue placeholder="All student types" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All student types</SelectItem>
            <SelectItem value="regular">Regular</SelectItem>
            <SelectItem value="lateral">Lateral</SelectItem>
          </SelectContent>
        </Select>
        <MentorFilterSelect value={mentorFilter} onChange={onMentorChange} options={mentorOptions} pickedName={mentorName} className="min-w-44 flex-1" />
        <Button
          type="button"
          onClick={handleLoad}
          disabled={disabled}
          className="whitespace-nowrap"
        >
          {isFetching ? "Loading…" : filtersChanged ? "Apply filters" : hasLoaded ? "Refresh" : "Load"}
        </Button>
      </div>
    </div>
  );
}
