"use client";

import { CalendarClock, CalendarPlus, Landmark, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CellView } from "@/lib/cells/service";
import { STATUTORY_BODY_NAME } from "@/lib/cells/types";

// A cell as a clean card: its mark, name and purpose, who heads it and who coordinates, then what the viewer can do.

const initials = (name: string) => name.replace(/^(dr|mr|mrs|ms|prof)\.?\s*/i, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");

export function StatutoryBodyBanner({ cells }: { cells: number }) {
  return (
    <div className="flex items-center gap-4 rounded-xl border bg-muted p-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><Landmark className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{STATUTORY_BODY_NAME}</p>
        <p className="text-xs text-muted-foreground">The top tier. Every forum below is formed with its approval.</p>
      </div>
      <div className="text-right"><p className="text-xl font-semibold leading-none tabular-nums">{cells}</p><p className="text-xs text-muted-foreground">{cells === 1 ? "forum" : "forums"}</p></div>
    </div>
  );
}

export function CellCard({ cell: c, stats, onManage, onCollegeEvent, onDepartmentEvent }: { cell: CellView; stats?: { upcoming: number; total: number }; onManage: () => void; onCollegeEvent: () => void; onDepartmentEvent: () => void }) {
  const byDepartment = new Map<string, string[]>();
  for (const x of c.coordinators) byDepartment.set(x.department, [...(byDepartment.get(x.department) ?? []), x.name]);

  return (
    <article className="flex flex-col rounded-xl border bg-card p-4 transition-colors hover:border-foreground/20 sm:p-6">
      <div className="flex items-start gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-md bg-primary/10 text-sm font-semibold text-primary" aria-hidden>{c.shortName.slice(0, 4).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="truncate text-lg font-semibold tracking-tight">{c.name}</h3>
            {c.myRole && <span className="rounded-full border border-primary/20 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">{c.myRole === "HEAD" ? "Faculty Head" : "Coordinator"}</span>}
          </div>
          <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{c.description}</p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 border-t pt-4 sm:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-medium text-muted-foreground">Faculty Head</p>
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{initials(c.headName)}</span>
            <div className="min-w-0"><p className="truncate text-sm font-medium">{c.headName}</p><p className="truncate text-xs text-muted-foreground">{c.headDepartment}</p></div>
          </div>
        </div>
        <div>
          <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Users className="size-3.5" />Coordinators{c.coordinators.length > 0 && ` (${c.coordinators.length})`}</p>
          {byDepartment.size === 0 ? <p className="text-sm text-muted-foreground">None named yet</p> : (
            <div className="space-y-1.5">{[...byDepartment.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([dept, names]) => (
              <p key={dept} className="text-sm"><span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium">{dept}</span> <span className="text-muted-foreground">{names.join(", ")}</span></p>
            ))}</div>
          )}
        </div>
      </div>

      {stats && (
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          <span className="flex items-center gap-1.5"><Users className="size-4" /><span className="font-medium tabular-nums text-foreground">{c.coordinators.length}</span> {c.coordinators.length === 1 ? "coordinator" : "coordinators"}</span>
          <span className="flex items-center gap-1.5"><CalendarClock className="size-4" /><span className="font-medium tabular-nums text-foreground">{stats.upcoming}</span> upcoming</span>
          <span className="tabular-nums"><span className="font-medium text-foreground">{stats.total}</span> {stats.total === 1 ? "event" : "events"} in all</span>
        </div>
      )}

      {c.myRole === "HEAD" && (
        <div className="mt-5 flex flex-wrap gap-2">
          <Button size="sm" onClick={onCollegeEvent}><CalendarPlus className="mr-1.5 size-4" />Whole-College Event</Button>
          <Button size="sm" variant="outline" onClick={onManage}>Manage Coordinators</Button>
        </div>
      )}
      {c.myRole === "COORDINATOR" && <div className="mt-5"><Button size="sm" onClick={onDepartmentEvent}><CalendarPlus className="mr-1.5 size-4" />Department Event</Button></div>}
    </article>
  );
}
