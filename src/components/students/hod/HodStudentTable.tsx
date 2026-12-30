"use client";

import type { Column } from "@/components/shared/DataTable";
import { cn } from "@/lib/utils";
import type { StudentRow } from "./types";

export function HodStudentTable({ students, visibleColumns, isFetching, onOpen }: {
  students: StudentRow[]; visibleColumns: Column<StudentRow>[]; isFetching: boolean; onOpen: (id: string) => void;
}) {
  return (
  <div className={cn("rounded-xl border overflow-hidden transition-opacity", isFetching && "opacity-60")}>
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 sticky top-0">
          <tr>
            {visibleColumns.map((col) => (
              <th
                key={col.key}
                className={cn(
                  "px-4 py-3 text-left font-medium text-muted-foreground whitespace-nowrap",
                  col.hideOnMobile && "hidden md:table-cell",
                  col.className
                )}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {students.map((row) => (
            <tr
              key={row.id}
              onClick={() => onOpen(row.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onOpen(row.id);
                }
              }}
              tabIndex={0}
              role="button"
              className="bg-background hover:bg-muted/30 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2"
            >
              {visibleColumns.map((col) => (
                <td
                  key={col.key}
                  className={cn("px-4 py-3 whitespace-nowrap", col.hideOnMobile && "hidden md:table-cell", col.className)}
                >
                  {col.render ? col.render(row) : String(row[col.key] ?? "-")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
  );
}
