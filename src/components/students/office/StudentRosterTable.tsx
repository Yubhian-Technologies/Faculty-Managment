"use client";

import { FileText, KeyRound, Pencil } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { CardContent } from "@/components/ui/card";
import { StudentDepartmentCell } from "@/components/students/StudentDepartmentCell";
import { LIST_ROSTER_FIELDS, rosterFieldDisplay } from "@/lib/students/rosterFields";
import { courseYearLabel, studentEntryType } from "@/lib/students/principalView";
import type { Department, StudentListItem } from "@/types";

// Course, Department, Section and Current year of Study are one column here ("Course and Year of Study").
const COLUMNS = LIST_ROSTER_FIELDS.filter((f) => f.key !== "department" && f.key !== "year");

// Selection checkboxes on this list (header "select all" + every row) - same
// treatment as hod/faculty/page.tsx's own SELECT_CHECKBOX_CLASS: a bit larger
// than the shared Checkbox default, with a clear 2px black border and a white
// fill so an unchecked box reads against the white table. Applied via
// className here so the shared Checkbox - used across the app - keeps its
// default look everywhere else.
const SELECT_CHECKBOX_CLASS =
  "h-5 w-5 border-2 border-foreground bg-card hover:border-primary [&_svg]:h-3.5 [&_svg]:w-3.5 " +
  "data-[state=checked]:border-primary data-[state=indeterminate]:border-primary " +
  "data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground";

export function StudentRosterTable({
  students, departments, page, pageSize, isFetching, selected, allPageSelected, somePageSelected,
  toggleSelectAllOnPage, toggleSelectOne, onOpen, onDocuments, onLogin, onEdit,
}: {
  students: StudentListItem[]; departments: Department[]; page: number; pageSize: number; isFetching: boolean;
  selected: Record<string, boolean>; allPageSelected: boolean; somePageSelected: boolean;
  toggleSelectAllOnPage: (checked: boolean | "indeterminate") => void;
  toggleSelectOne: (id: string, checked: boolean | "indeterminate") => void;
  onOpen: (id: string) => void; onDocuments: (id: string) => void;
  onLogin: (s: StudentListItem) => void; onEdit: (s: StudentListItem) => void;
}) {
  // Keeps the previous page's rows visible (rather than swapping to a skeleton) while a page/filter change is in flight, so the table doesn't flicker or reflow for every navigation - only dimmed to signal a refresh is happening.
  return (
    <CardContent className={`p-0 transition-opacity ${isFetching ? "opacity-60" : ""}`}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          {/* The template's identity columns and nothing else - the rest
              of the admission detail (gender, contacts, email …) is a
              click away in the detail dialog rather than widening this
              table. S.No is the row's position on the current page. */}
          <thead>
            <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <th className="p-3 font-medium w-10">
                <Checkbox
                  checked={allPageSelected ? true : somePageSelected ? "indeterminate" : false}
                  onCheckedChange={toggleSelectAllOnPage}
                  aria-label="Select all on this page"
                  className={SELECT_CHECKBOX_CLASS}
                />
              </th>
              <th className="p-3 font-medium">S.No</th>
              {COLUMNS.map((f) => (
                <th key={f.key} className="p-3 font-medium whitespace-nowrap">{f.key === "course" ? "Course and Year of Study" : f.label}</th>
              ))}
              <th className="p-3 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {students.map((s, i) => (
              <tr
                key={s.id}
                onClick={() => onOpen(s.id)}
                className={`border-b last:border-0 cursor-pointer hover:bg-muted/40 transition-colors ${i % 2 === 0 ? "" : "bg-muted/20"}`}
              >
                <td className="p-3" onClick={(e) => e.stopPropagation()}>
                  <Checkbox
                    checked={!!selected[s.id]}
                    onCheckedChange={(checked) => toggleSelectOne(s.id, checked)}
                    aria-label={`Select ${s.name}`}
                    className={SELECT_CHECKBOX_CLASS}
                  />
                </td>
                <td className="p-3 text-muted-foreground whitespace-nowrap">{(page - 1) * pageSize + i + 1}</td>
                {COLUMNS.map((f) => {
                  const value = f.key === "studentType" ? studentEntryType(s) : rosterFieldDisplay(f, s);
                  return (
                    <td key={f.key} className={`p-3 whitespace-nowrap ${f.key === "name" ? "font-medium" : ""}`}>
                      {f.key === "course" ? (
                        <div className="space-y-0.5">
                          <div className="font-medium">{courseYearLabel(s, departments) || <span className="text-muted-foreground/50">—</span>}</div>
                          <div className="text-xs text-muted-foreground">
                            <StudentDepartmentCell department={s.department} coreDepartment={s.secondaryDepartment} />
                          </div>
                        </div>
                      ) : value || <span className="text-muted-foreground/50">—</span>}
                    </td>
                  );
                })}
                {/* stopPropagation so the row's own "open details" click
                    doesn't fire behind the action being taken. */}
                <td className="p-3 text-right whitespace-nowrap">
                  <button
                    onClick={(e) => { e.stopPropagation(); onDocuments(s.id); }}
                    className="p-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                    title="Documents"
                  >
                    <FileText className="h-4 w-4" />
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); onLogin(s); }}
                    className="p-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                    title={s.uid ? "Reset login password" : "Create login"}
                  >
                    <KeyRound className="h-4 w-4" />
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); onEdit(s); }}
                    className="p-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                    title="Edit student"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </CardContent>
  );
}
