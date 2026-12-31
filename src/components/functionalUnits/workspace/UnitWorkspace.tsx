"use client";

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { useAuthStore } from "@/store/authStore";
import type { FunctionalUnit } from "@/types/functionalUnit";
import type { RosterRow, TodayStatus, UnitRoster } from "@/lib/functionalUnits/roster";
import { fuApi } from "../client";

// The unit head's workspace ("Working as: Main Head / Sub-Unit Head"): every page under /functional-units shares this
// shell - a unit picker (when they head more than one, or a main unit with sub-units), their role, and the roster.

export const UNIT_API = "/api/college/functional-units";
const STORE_KEY = "fms-functional-unit";

export interface WorkspaceCtx {
  unit: FunctionalUnit;
  units: FunctionalUnit[];
  roster: UnitRoster | undefined;
  rosterLoading: boolean;
  refetchRoster: () => void;
}

/** The units the viewer may open, and the one picked (kept per browser; `?unit=` wins). */
function usePickedUnit() {
  const uid = useAuthStore((s) => s.user?.uid);
  const list = useQuery({ queryKey: ["functional-units", UNIT_API], queryFn: () => fuApi<{ units: FunctionalUnit[] }>(UNIT_API) });
  const [picked, setPicked] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get("unit") ?? window.localStorage.getItem(`${STORE_KEY}:${uid ?? ""}`);
  });
  const units = (list.data?.units ?? []).filter((u) => u.active);
  const unit = units.find((u) => u.id === picked) ?? units.find((u) => u.head?.uid === uid) ?? units[0] ?? null;
  const pick = (id: string) => {
    setPicked(id);
    window.localStorage.setItem(`${STORE_KEY}:${uid ?? ""}`, id);
    const url = new URL(window.location.href);
    url.searchParams.delete("unit");
    window.history.replaceState(null, "", url.pathname + url.search);
  };
  return { list, units, unit, pick, uid };
}

export function UnitWorkspace({ title, description, children }: { title: string; description: string; children: (ctx: WorkspaceCtx) => ReactNode }) {
  const { list, units, unit, pick, uid } = usePickedUnit();
  const roster = useQuery({
    queryKey: ["functional-units", "roster", unit?.id],
    queryFn: () => fuApi<UnitRoster>(`${UNIT_API}/${unit!.id}?part=roster`),
    enabled: !!unit,
    staleTime: 60_000,
  });
  const role = !unit ? null : unit.head?.uid === uid ? (unit.parentId ? "Sub-Unit Head" : "Main Head") : "Main Head";
  return (
    <div className="space-y-5">
      <PageHeader title={title} description={description} />
      {list.isLoading ? <div className="h-24 animate-pulse rounded-lg bg-muted" />
        : list.isError ? <p className="text-sm text-destructive">{(list.error as Error).message}</p>
        : !unit ? <p className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">You don&apos;t head any unit now.</p>
        : (
          <>
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2">
              {units.length > 1 ? (
                <select className="h-10 rounded-md border border-input bg-background px-3 text-sm font-medium" value={unit.id} onChange={(e) => pick(e.target.value)} aria-label="Unit">
                  {units.map((u) => <option key={u.id} value={u.id}>{u.parentId ? `  ${u.parentName ?? ""} > ${u.name}` : u.name}</option>)}
                </select>
              ) : <span className="font-semibold">{unit.name}</span>}
              <Badge variant="outline">{unit.code}</Badge>
              {unit.parentId && <Badge variant="secondary">Sub-unit of {unit.parentName ?? "the main unit"}</Badge>}
              {role && <Badge>{role}</Badge>}
            </div>
            {children({ unit, units, roster: roster.data, rosterLoading: roster.isLoading, refetchRoster: () => void roster.refetch() })}
          </>
        )}
    </div>
  );
}

export const TODAY_LABEL: Record<TodayStatus, string> = {
  PRESENT: "Present", LATE: "Late", HALF_DAY: "Half Day", ON_LEAVE: "On Leave", ON_DUTY: "On Duty", ABSENT: "Absent",
  HOLIDAY: "Holiday", WEEKEND: "Weekend", NOT_CHECKED_IN: "Not Checked In",
};
const TODAY_TONE: Record<TodayStatus, string> = {
  PRESENT: "bg-green-100 text-green-800", LATE: "bg-amber-100 text-amber-800", HALF_DAY: "bg-amber-100 text-amber-800",
  ON_LEAVE: "bg-blue-100 text-blue-800", ON_DUTY: "bg-blue-100 text-blue-800", ABSENT: "bg-red-100 text-red-800",
  HOLIDAY: "bg-muted text-muted-foreground", WEEKEND: "bg-muted text-muted-foreground", NOT_CHECKED_IN: "bg-muted text-muted-foreground",
};

export function TodayBadge({ today }: { today: RosterRow["today"] }) {
  if (!today) return <span className="text-muted-foreground">-</span>;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${TODAY_TONE[today.status]}`}>
      {TODAY_LABEL[today.status]}{today.checkIn ? ` ${today.checkIn}` : ""}{today.checkOut ? ` - ${today.checkOut}` : ""}
    </span>
  );
}

export const idOf = (r: RosterRow) => (r.person.kind === "STUDENT" ? r.person.rollNumber : r.person.employeeId) ?? "";
export const roleOf = (r: RosterRow, unit: FunctionalUnit) =>
  r.role === "HEAD" ? (r.unitId === unit.id ? "Head" : "Sub-Unit Head") : r.person.kind === "STUDENT" ? "Student" : r.person.kind === "STAFF" ? "Staff Member" : "Member";
export const classOf = (r: RosterRow) =>
  r.person.kind === "STUDENT" && r.person.year ? `${["", "I", "II", "III", "IV", "V"][r.person.year] ?? r.person.year}${r.person.section ? `-${r.person.section}` : ""}` : "";

export function StatCard({ label, value, tone }: { label: string; value: number | string; tone?: string }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${tone ?? ""}`}>{value}</p>
    </div>
  );
}
