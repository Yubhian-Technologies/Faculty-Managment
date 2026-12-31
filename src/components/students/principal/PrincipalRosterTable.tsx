"use client";

import { Card, CardContent } from "@/components/ui/card";
import { StudentDepartmentCell } from "@/components/students/StudentDepartmentCell";
import { LIST_ROSTER_FIELDS, rosterFieldDisplay } from "@/lib/students/rosterFields";
import { courseYearLabel, studentEntryType } from "@/lib/students/principalView";
import type { Department, StudentListItem } from "@/types";

// Course, Department, Section and Current year of Study are one column here ("Course and Year of Study").
const COLUMNS = LIST_ROSTER_FIELDS.filter((f) => f.key !== "department" && f.key !== "year");

/** One page of the Principal / VP students list (view only). A row opens the student. */
export function PrincipalRosterTable({ students, departments, firstNumber, isFetching, onOpen }: {
  students: StudentListItem[];
  departments: Department[];
  /** S.No of the first row on this page. */
  firstNumber: number;
  isFetching: boolean;
  onOpen: (studentId: string) => void;
}) {
  return (
    <Card>
      <CardContent className={`p-0 transition-opacity ${isFetching ? "opacity-60" : ""}`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <th className="p-3 font-medium">S.No</th>
                {COLUMNS.map((f) => (
                  <th key={f.key} className="p-3 font-medium whitespace-nowrap">{f.key === "course" ? "Course and Year of Study" : f.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {students.map((s, i) => (
                <tr
                  key={s.id}
                  onClick={() => onOpen(s.id)}
                  className={`border-b last:border-0 cursor-pointer hover:bg-muted/40 transition-colors ${i % 2 === 0 ? "" : "bg-muted/20"}`}
                >
                  <td className="p-3 text-muted-foreground whitespace-nowrap">{firstNumber + i}</td>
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
