"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import type { StudentWeekCell, StudentWeekCellStatus, StudentWeekGridData } from "@/lib/dashboard/studentDashboard";
import { hhmm12, Legend } from "@/components/dashboard/DashboardParts";

// Student's weekly class attendance grid (Mon-Sat x P1..Pn), matching HOD Dashboard's ClassGrid look.

const CELL_STYLE: Record<StudentWeekCellStatus, { cls: string; label: string; text?: string }> = {
  PRESENT: { cls: "bg-emerald-500 text-white", label: "Present" },
  ABSENT: { cls: "bg-red-500 text-white", label: "Absent" },
  ON_DUTY: { cls: "bg-emerald-500 text-white", label: "Present (On Duty)" },
  NOW: { cls: "bg-slate-100 text-slate-400 ring-1 ring-inset ring-slate-200", label: "Scheduled" },
  NOT_POSTED: { cls: "bg-amber-100 text-amber-900 ring-1 ring-inset ring-amber-300", label: "Not Marked", text: "!" },
  UPCOMING: { cls: "bg-slate-100 text-slate-400 ring-1 ring-inset ring-slate-200", label: "Scheduled" },
};

function shortDayDate(iso: string): string {
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${months[m - 1] ?? ""}`;
}

export function StudentWeeklyGrid({
  data,
  today,
}: {
  data: StudentWeekGridData;
  today: string;
}) {
  const [picked, setPicked] = useState<string | null>(null);

  if (data.periods.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">No weekly timetable configured for your section.</p>;
  }

  const countedCell = (c?: StudentWeekCell) =>
    c && (c.status === "PRESENT" || c.status === "ABSENT");

  const absentItems = data.days.flatMap((d) =>
    data.periods
      .map((p) => {
        const c = data.cells[`${d.date}|${p}`];
        return c?.status === "ABSENT" ? { day: d.label, date: d.date, period: p, code: c.code, faculty: c.faculty } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
  );

  const pickedCell = picked ? data.cells[picked] : undefined;
  const pickedDay = picked ? data.days.find((d) => d.date === picked.split("|")[0]) : undefined;

  return (
    <>
      <div className="flex w-full max-w-full items-start">
        {/* The day labels are a pane of their own, NOT a sticky column inside the scrolling table: on a phone the period cells
            can then never be drawn under / beside them while you swipe (sticky columns flicker and show cell edges there). Rows
            line up because every row is the same height in both tables. */}
        <table className="shrink-0 border-separate border-spacing-1 text-xs">
          <thead>
            <tr><th className="h-6 pr-1.5 text-left text-[11px] font-medium text-muted-foreground sm:pr-2">Day</th></tr>
          </thead>
          <tbody>
            {data.days.map((d) => {
              const isToday = d.date === today;
              return (
                <tr key={d.date}>
                  <th scope="row" className={cn("h-7 whitespace-nowrap pr-1.5 text-left font-semibold sm:h-8 sm:pr-2", isToday ? "text-primary" : "text-foreground/85")}>
                    <span className="inline-flex items-center gap-1 sm:gap-1.5">
                      <span>{d.label}</span>
                      <span className={cn("text-[10px] font-normal tabular-nums", isToday ? "text-primary/80" : "text-muted-foreground")}>
                        {shortDayDate(d.date)}
                      </span>
                      {isToday && (
                        <span className="rounded bg-primary/10 px-1 py-0.5 text-[9px] font-bold uppercase text-primary">
                          Today
                        </span>
                      )}
                    </span>
                  </th>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr><th scope="row" className="h-6 pr-1.5 text-left font-semibold sm:pr-2">Total</th></tr>
          </tfoot>
        </table>

        <div className="min-w-0 flex-1 overflow-x-auto">
        <table className="w-full border-separate border-spacing-1 text-xs">
          <thead>
            <tr>
              {data.periods.map((p) => (
                <th key={p} className="h-6 font-medium text-muted-foreground">
                  P{p}
                </th>
              ))}
              <th className="h-6 pl-1.5 text-right font-medium text-muted-foreground sm:pl-2">Total</th>
            </tr>
          </thead>
          <tbody>
            {data.days.map((d) => {
              const dayCounted = data.periods
                .map((p) => data.cells[`${d.date}|${p}`])
                .filter(countedCell);
              const dayPresent = dayCounted.filter((c) => c!.status === "PRESENT").length;
              const dayTotal = dayCounted.length;

              return (
                <tr key={d.date}>
                  {d.holidayReason && !data.periods.some((p) => data.cells[`${d.date}|${p}`]) ? (
                    <td
                      colSpan={data.periods.length}
                      className="h-7 sm:h-8 rounded-md bg-muted/50 px-2 text-center text-[11px] font-medium text-muted-foreground"
                    >
                      {d.holidayReason}
                    </td>
                  ) : (
                    data.periods.map((p) => {
                      const key = `${d.date}|${p}`;
                      const c = data.cells[key];
                      if (!c) {
                        return (
                          <td key={p} className="h-7 sm:h-8 min-w-10 sm:min-w-12 text-center text-muted-foreground/50">
                            –
                          </td>
                        );
                      }
                      const style = CELL_STYLE[c.status];
                      const subLabel = c.code.length > 7 ? `${c.code.slice(0, 6)}…` : c.code;
                      return (
                        <td key={p} className="p-0">
                          <button
                            type="button"
                            onClick={() => setPicked(picked === key ? null : key)}
                            title={`${d.label} · P${p} · ${c.subjectName} (${style.label})`}
                            className={cn(
                              "flex h-7 sm:h-8 w-full min-w-10 sm:min-w-12 items-center justify-center rounded-md px-1 sm:px-1.5 text-center text-[10px] sm:text-[11px] font-semibold transition",
                              style.cls,
                              // The selected cell is marked INSIDE its own box (an outline is drawn outside it and, on a scrolled
                              // table, was drawn over the sticky day column).
                              picked === key && "ring-2 ring-inset ring-primary"
                            )}
                          >
                            <span className="truncate">{style.text ?? subLabel}</span>
                          </button>
                        </td>
                      );
                    })
                  )}

                  <td className="pl-1.5 sm:pl-2 text-right text-[11px] font-semibold tabular-nums text-foreground/80">
                    {dayTotal > 0 ? `${dayPresent}/${dayTotal}` : "–"}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              {data.periods.map((p) => {
                const cs = data.days.map((d) => data.cells[`${d.date}|${p}`]).filter(countedCell);
                const pr = cs.filter((c) => c!.status === "PRESENT").length;
                const tot = cs.length;
                return (
                  <td key={p} className="h-6 text-center text-[11px] font-semibold tabular-nums text-foreground/80">
                    {tot > 0 ? `${pr}/${tot}` : "–"}
                  </td>
                );
              })}
              {(() => {
                const all = Object.values(data.cells).filter(countedCell);
                const pr = all.filter((c) => c!.status === "PRESENT").length;
                return (
                  <td className="h-6 pl-2 text-right text-[11px] font-bold tabular-nums text-foreground">
                    {all.length > 0 ? `${pr}/${all.length}` : "–"}
                  </td>
                );
              })()}
            </tr>
          </tfoot>
        </table>
        </div>
      </div>

      {pickedCell && pickedDay && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
          <div className="space-y-0.5">
            <p className="font-semibold">
              {pickedDay.label} ({shortDayDate(pickedDay.date)}) · P{pickedCell.periodNumber} · {pickedCell.subjectName}
              {pickedCell.code && pickedCell.code !== pickedCell.subjectName ? ` (${pickedCell.code})` : ""}
            </p>
            <p className="text-muted-foreground">
              {pickedCell.startTime && pickedCell.endTime
                ? `${hhmm12(pickedCell.startTime)} – ${hhmm12(pickedCell.endTime)} · `
                : ""}
              {pickedCell.faculty || "Faculty not assigned"}
              {pickedCell.room ? ` · Room ${pickedCell.room}` : ""}
              {pickedCell.labBatch ? ` · Batch ${pickedCell.labBatch}` : ""}
              {" · "}
              <span className="font-semibold text-foreground">{CELL_STYLE[pickedCell.status].label}</span>
            </p>
            {pickedCell.classNotes ? (
              <p className="pt-0.5 text-foreground">
                <span className="font-semibold">Topic covered: </span>
                <span className="whitespace-pre-wrap break-words">{pickedCell.classNotes}</span>
                {pickedCell.unitsCovered ? <span className="text-muted-foreground"> ({pickedCell.unitsCovered})</span> : null}
              </p>
            ) : (pickedCell.status === "PRESENT" || pickedCell.status === "ABSENT" || pickedCell.status === "ON_DUTY") ? (
              <p className="pt-0.5 text-muted-foreground">Topic not posted for this period.</p>
            ) : null}
          </div>
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => setPicked(null)}
          >
            Close
          </button>
        </div>
      )}

      <Legend
        items={[
          { color: "#10b981", label: "Present" },
          { color: "#ef4444", label: "Absent" },
          { color: "#fcd34d", label: "Not Marked !" },
          { color: "#cbd5e1", label: "Scheduled" },
        ]}
      />

      {absentItems.length > 0 && (
        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5">
          <p className="mb-1 text-xs font-semibold text-red-700">Absent periods this week</p>
          <ul className="grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
            {absentItems.map((a) => (
              <li key={`${a.date}-${a.period}`} className="truncate text-red-900">
                <b className="font-semibold">{a.day}</b> · P{a.period} {a.code}
                {a.faculty ? ` · ${a.faculty}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}


