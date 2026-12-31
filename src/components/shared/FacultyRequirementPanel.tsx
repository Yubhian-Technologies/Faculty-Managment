"use client";

import { Users, TrendingUp, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import type { FacultyRequirementResult } from "@/app/api/college/faculty-requirement/route";

interface Props {
  data: FacultyRequirementResult;
  highlightDesignation?: string | null; // key like "PROFESSOR" - highlights that row
  compact?: boolean;
}

function StatusIcon({ gap, surplus }: { gap: number; surplus: number }) {
  if (gap > 0) return <AlertTriangle className="size-4 shrink-0 text-destructive" aria-hidden />;
  if (surplus > 0) return <TrendingUp className="size-4 shrink-0 text-primary" aria-hidden />;
  return <CheckCircle2 className="size-4 shrink-0 text-green-800" aria-hidden />;
}

function rowBg(gap: number, highlight: boolean) {
  if (highlight) return "bg-primary/10";
  if (gap > 0) return "bg-red-50";
  return "";
}

export function FacultyRequirementPanel({ data, highlightDesignation, compact }: Props) {
  const noStudents = data.totalStudents === 0;

  return (
    <div className="overflow-hidden rounded-xl border bg-card text-card-foreground">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted px-4 py-3">
        <div className="flex min-w-0 items-start gap-2">
          <Users className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <h2 className="min-w-0 break-words text-sm font-semibold">Faculty Requirement - {data.department}</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Ratio 1:{data.studentFacultyRatio} · Cadre {data.cadreRatio}
        </p>
      </div>

      {/* No sections yet */}
      {noStudents && (
        <div className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground">
          <Info className="size-4 shrink-0" aria-hidden />
          No sections with students found for this department. Add sections and student counts first.
        </div>
      )}

      {!noStudents && (
        <>
          {/* Summary strip */}
          <dl className="grid grid-cols-3 divide-x border-b text-center">
            {[
              { label: "Students", value: data.totalStudents, tone: "" },
              { label: "Required", value: data.totalRequired, tone: "" },
              {
                label: "Overall Gap",
                value: data.totalGap > 0 ? `Short by ${data.totalGap}` : "Met",
                tone: data.totalGap > 0 ? "text-destructive" : "text-green-800",
              },
            ].map((stat) => (
              <div key={stat.label} className="flex flex-col-reverse justify-end px-2 py-3">
                <dt className="text-xs text-muted-foreground">{stat.label}</dt>
                <dd className={`text-lg font-semibold tabular-nums ${stat.tone}`}>{stat.value}</dd>
              </div>
            ))}
          </dl>

          {/* Cadre table */}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Faculty required, current and gap for each designation</caption>
              <thead className={compact ? "sr-only" : "border-b text-xs text-muted-foreground"}>
                <tr>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Designation</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Required</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Current</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Gap</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.cadre.map((c) => {
                  const highlight = highlightDesignation === c.key;
                  return (
                    <tr key={c.key} className={rowBg(c.gap, highlight)}>
                      <th scope="row" className="px-3 py-3 text-left font-normal">
                        <span className="flex items-center gap-2">
                          <StatusIcon gap={c.gap} surplus={c.surplus} />
                          <span className={highlight ? "font-semibold" : ""}>
                            {c.label} <span className="text-xs text-muted-foreground">(×{c.cadreRatioPart})</span>
                          </span>
                        </span>
                      </th>
                      <td className="px-2 py-3 text-right font-medium tabular-nums">{c.required}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{c.current}</td>
                      <td className={`px-3 py-3 text-right font-semibold tabular-nums ${
                        c.gap > 0 ? "text-destructive" : c.surplus > 0 ? "text-primary" : "text-green-800"
                      }`}>
                        {c.gap > 0 ? `−${c.gap}` : c.surplus > 0 ? `+${c.surplus}` : "Met"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Legend */}
          <ul className="flex flex-wrap gap-3 border-t bg-muted px-4 py-2 text-xs text-muted-foreground">
            <li className="flex items-center gap-1"><AlertTriangle className="size-3 text-destructive" aria-hidden /> Shortage</li>
            <li className="flex items-center gap-1"><CheckCircle2 className="size-3 text-green-800" aria-hidden /> Met</li>
            <li className="flex items-center gap-1"><TrendingUp className="size-3 text-primary" aria-hidden /> Surplus (cannot substitute lower cadre)</li>
          </ul>
        </>
      )}
    </div>
  );
}
