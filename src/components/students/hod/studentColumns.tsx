"use client";

import { ArrowRightLeft, CalendarCheck, Pencil } from "lucide-react";
import type { Column } from "@/components/shared/DataTable";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toRoman } from "@/lib/academic/format";
import { Missing, PctCell, TodayStatus, type OverviewStudent } from "./StudentsOverview";
import type { StudentRow } from "./types";

const STATUS_VARIANTS: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  REGULAR: "default",
  DETAINED: "outline",
  GRADUATED: "secondary",
};

// Selection checkboxes on this list (header "select all" + every row) - same
// treatment as hod/faculty/page.tsx's own SELECT_CHECKBOX_CLASS: a bit larger
// than the shared Checkbox default, with a clear 2px black border and a white
// fill so an unchecked box reads against the white table. Applied via
// className here so the shared Checkbox - used across the app - keeps its
// default look everywhere else.
const SELECT_CHECKBOX_CLASS =
  "h-5 w-5 border-2 border-black bg-white hover:border-primary [&_svg]:h-3.5 [&_svg]:w-3.5 " +
  "data-[state=checked]:border-primary data-[state=indeterminate]:border-primary " +
  "data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground";

/** The columns of the list on screen: Students (attendance, counsellor, mobile), Allocation (tick boxes) or incoming. */
export function studentColumns({
  students, selectedIds, setAllSelected, toggleSelected, overviewRows, allocating, isFreshmanView, onAttendance, openAssign, openEdit,
}: {
  students: StudentRow[]; selectedIds: Set<string>;
  setAllSelected: (rows: StudentRow[], checked: boolean) => void;
  toggleSelected: (row: StudentRow, checked: boolean) => void;
  overviewRows: Record<string, OverviewStudent> | null; allocating: boolean; isFreshmanView: boolean;
  onAttendance: (r: StudentRow) => void; openAssign: (r: StudentRow) => void; openEdit: (r: StudentRow) => void;
}): Column<StudentRow>[] {
  const allInViewSelected = students.length > 0 && students.every((s) => selectedIds.has(s.id));
  const someInViewSelected = students.some((s) => selectedIds.has(s.id)) && !allInViewSelected;

  const columns: Column<StudentRow>[] = [
    {
      key: "select",
      excludeFromCsv: true,
      className: "w-10",
      header: (
        <Checkbox
          checked={allInViewSelected ? true : someInViewSelected ? "indeterminate" : false}
          onCheckedChange={(checked) => setAllSelected(students, checked === true)}
          aria-label="Select all students in view"
          className={SELECT_CHECKBOX_CLASS}
        />
      ),
      // The row itself navigates on click - keep the tick from doing that too.
      render: (r) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Checkbox
            checked={selectedIds.has(r.id)}
            onCheckedChange={(checked) => toggleSelected(r, checked === true)}
            aria-label={`Select ${r.name}`}
            className={SELECT_CHECKBOX_CLASS}
          />
        </div>
      ),
    },
    { key: "rollNumber", header: "Regd. No", render: (r) => <span className="font-medium">{r.rollNumber || "—"}</span> },
    { key: "name", header: "Name" },
    {
      key: "section",
      header: "Section",
      render: (r) =>
        r.section
          ? <span className="whitespace-nowrap">{[toRoman(r.year), r.section].filter(Boolean).join(" - ")}</span>
          : <Badge variant="outline" className="text-amber-600 border-amber-300">Unassigned</Badge>,
    },
    // From the overview (the same figures as the HOD dashboard): today's mark, semester %, mentor, mobile.
    { key: "today", header: "Today", excludeFromCsv: true, render: (r) => <TodayStatus s={overviewRows?.[r.id]} /> },
    { key: "attendancePct", header: "Attendance", excludeFromCsv: true, render: (r) => <PctCell p={overviewRows?.[r.id]?.p} /> },
    { key: "mentor", header: "Counsellor", hideOnMobile: true, excludeFromCsv: true, render: (r) => !overviewRows ? <span className="text-muted-foreground/40">-</span> : overviewRows[r.id]?.m ? <span className="text-sm">{overviewRows[r.id]!.m}</span> : <Missing>Not assigned</Missing> },
    { key: "mobile", header: "Mobile", hideOnMobile: true, excludeFromCsv: true, render: (r) => !overviewRows ? <span className="text-muted-foreground/40">-</span> : overviewRows[r.id]?.mob ? <span className="text-sm tabular-nums">{overviewRows[r.id]!.mob}</span> : <Missing>Missing</Missing> },
    {
      key: "status",
      header: "Status",
      render: (r) => <Badge variant={STATUS_VARIANTS[r.status] ?? "secondary"}>{r.status}</Badge>,
    },
    {
      key: "labBatch",
      header: "Lab Batch",
      hideOnMobile: true,
      // Which split-lab sub-group this student sits in (see
      // StudentRecord.labBatch's own doc-comment) - blank until the HOD
      // manually assigns one via the row's Edit action.
      render: (r) => r.labBatch
        ? <span className="text-sm text-muted-foreground">{r.labBatch}</span>
        : <span className="text-sm text-muted-foreground/40">—</span>,
    },
    {
      key: "actions",
      header: "",
      render: (r) => (
        // stopPropagation - the row itself opens the full read-only profile
        // on click (onRowClick below), which these actions must not trigger.
        <div className="flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onAttendance(r)}
            title="View attendance history"
          >
            <CalendarCheck className="h-3.5 w-3.5" />
          </Button>
          {allocating && (
            <Button variant="ghost" size="sm" onClick={() => openAssign(r)} title={r.section ? "Move to a different section" : "Assign to a section"}>
              <ArrowRightLeft className="h-3.5 w-3.5" />
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => openEdit(r)} title="Set Regd. No, status and lab batch">
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  // The read-only incoming list has no select / action columns.
  // Lab Batch only when someone in view has one; the overview's columns only on the department roster.
  const anyLabBatch = students.some((r) => !!r.labBatch);
  const overviewKeys = new Set(["today", "attendancePct", "mentor", "mobile"]);
  const baseColumns = columns.filter((c) => (c.key !== "labBatch" || anyLabBatch) && (!isFreshmanView || !overviewKeys.has(c.key)));
  // Students view: no tick boxes (selecting is for allocation); Allocation view: a plain list without the overview's
  // attendance / mentor / mobile columns.
  const viewColumns = allocating ? baseColumns.filter((c) => !overviewKeys.has(c.key)) : baseColumns.filter((c) => c.key !== "select");
  const visibleColumns = isFreshmanView ? viewColumns.filter((c) => c.key !== "actions" && c.key !== "select") : viewColumns;

  return visibleColumns;
}
