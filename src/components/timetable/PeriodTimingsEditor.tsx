"use client";

import { Fragment } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { checkPeriodTimings, minutesBetween, type PeriodDraft } from "@/lib/timetable/periodTimingCheck";
import { cn, formatTime12h } from "@/lib/utils";
import type { CourseYearTiming } from "@/types";

interface Props {
  /** "B.Tech · 2nd Year" - whose day is being edited. */
  scopeLabel: string;
  timing: CourseYearTiming;
  periods: PeriodDraft[];
  saving: boolean;
  onChange: (index: number, field: keyof PeriodDraft, value: string) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  onCancel: () => void;
  onSave: () => void;
}

// Period | Start | End | Duration (from sm) | Remove
const COLUMNS = "grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_2.5rem] items-center gap-2 px-3 sm:grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)_5rem_2.5rem] sm:gap-3 sm:px-4";

export function PeriodTimingsEditor({ scopeLabel, timing, periods, saving, onChange, onAdd, onRemove, onCancel, onSave }: Props) {
  const { errors, breaks } = checkPeriodTimings(periods, timing);
  const isShort = (gap: number | null, required: number) => gap !== null && gap < required;
  const problems = errors.filter(Boolean).length + breaks.filter((b) => isShort(b.gapMinutes, b.requiredMinutes)).length;
  const breakCount = (timing.lunchBreak ? 1 : 0) + (timing.shortBreaks?.length ?? 0);

  return (
    <Card className="mx-auto w-full max-w-2xl">
      <CardHeader>
        <CardTitle>Edit Period Timings</CardTitle>
        <CardDescription>{scopeLabel}. Applies to every section of this year.</CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <dl className="grid grid-cols-3 gap-3 rounded-md border bg-muted p-3">
          <div className="col-span-3 sm:col-span-1">
            <dt className="text-xs text-muted-foreground">College Day</dt>
            <dd className="text-sm font-medium tabular-nums">
              {formatTime12h(timing.collegeStartTime)} to {formatTime12h(timing.collegeEndTime)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Periods</dt>
            <dd className="text-sm font-medium tabular-nums">{periods.length}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Breaks</dt>
            <dd className="text-sm font-medium tabular-nums">{breakCount}</dd>
          </div>
        </dl>

        <div className="overflow-hidden rounded-md border">
          <div className={cn(COLUMNS, "border-b bg-muted py-2 text-xs text-muted-foreground")} aria-hidden>
            <span>Period</span>
            <span>Start Time</span>
            <span>End Time</span>
            <span className="hidden sm:block">Duration</span>
            <span />
          </div>

          <ul className="divide-y">
            {periods.map((p, i) => {
              const duration = minutesBetween(p.startTime, p.endTime);
              const errorId = errors[i] ? `period-${i + 1}-error` : undefined;
              return (
                <Fragment key={i}>
                  <li className="py-2">
                    <div className={COLUMNS}>
                      <span className="text-sm font-medium tabular-nums">
                        <span className="sr-only sm:not-sr-only">Period </span>{i + 1}
                      </span>
                      {(["startTime", "endTime"] as const).map((field) => (
                        <Input
                          key={field}
                          type="time"
                          value={p[field]}
                          onChange={(e) => onChange(i, field, e.target.value)}
                          aria-label={`Period ${i + 1} ${field === "startTime" ? "start" : "end"} time`}
                          aria-invalid={Boolean(errors[i])}
                          aria-describedby={errorId}
                          className={cn("min-w-0 tabular-nums", errors[i] && "border-destructive")}
                        />
                      ))}
                      <span className="hidden text-sm text-muted-foreground tabular-nums sm:block">
                        {duration !== null && duration > 0 ? `${duration} min` : "-"}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => onRemove(i)}
                        disabled={periods.length <= 1 || saving}
                        aria-label={`Remove Period ${i + 1}`}
                      >
                        <Trash2 className="size-4 text-muted-foreground" />
                      </Button>
                    </div>
                    {errors[i] && <p id={errorId} className="px-3 pt-1 text-xs text-destructive sm:px-4">{errors[i]}</p>}
                  </li>

                  {breaks.filter((b) => b.afterIndex === i).map((b) => {
                    const short = isShort(b.gapMinutes, b.requiredMinutes);
                    return (
                      <li key={b.label} className="bg-muted px-3 py-2 sm:px-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium">{b.label} · {b.requiredMinutes} min</span>
                          {p.endTime && periods[i + 1]?.startTime && (
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {formatTime12h(p.endTime)} to {formatTime12h(periods[i + 1].startTime)}
                            </span>
                          )}
                        </div>
                        {short && (
                          <p className="pt-1 text-xs text-destructive">
                            Only {Math.max(0, b.gapMinutes ?? 0)} min free. Start Period {i + 2} later, or change the break in the college day timings.
                          </p>
                        )}
                      </li>
                    );
                  })}
                </Fragment>
              );
            })}
          </ul>
        </div>

        <Button type="button" variant="outline" onClick={onAdd} disabled={saving} className="w-full">
          <Plus className="mr-2 size-4" />Add Period
        </Button>

        <p className="text-xs text-muted-foreground">
          The college day and breaks are set by the Principal or College Office.
        </p>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
          <p role="status" className="mr-auto text-sm text-destructive">
            {problems > 0 && `Fix ${problems} ${problems === 1 ? "problem" : "problems"} to save.`}
          </p>
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
          <Button type="button" onClick={onSave} loading={saving} disabled={problems > 0 || saving}>Save</Button>
        </div>
      </CardContent>
    </Card>
  );
}
