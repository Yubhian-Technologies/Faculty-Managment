"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BedDouble,
  Building2,
  CalendarDays,
  ChevronRight,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BlockSummary } from "@/lib/hostel/server";
import type { HostelAcademicYearEntry } from "@/types/hostel";
import type { HostelMode } from "./HostelConsole";

export type OverviewPayload = {
  blocks: BlockSummary[];
  totals: { blocks: number; rooms: number; beds: number; acBeds?: number; occupied: number };
  byCollege: Record<string, number>;
  staffCounts?: { wardens: number; reps: number; caretakers: number };
  ops?: {
    openIncidents: number;
    pendingAssetRequests: number;
    approvedAssetRequests: number;
    pendingIssues: number;
    upcomingMeetings: number;
    sharedMeetings: number;
  };
  blockDetails?: Record<string, {
    wardenNames: string[];
    repCount: number;
    caretakerCount: number;
    openIncidents: number;
    pendingIssues: number;
    pendingAssetRequests: number;
  }>;
  academicYears?: HostelAcademicYearEntry[];
};

function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
}

export function HostelOverviewPanel({
  mode,
  data,
  isLoading,
  isError,
  collegeName,
  onOpenRooms,
  onOpenAcademic,
}: {
  mode: HostelMode;
  data?: OverviewPayload;
  isLoading: boolean;
  isError: boolean;
  collegeName: (id: string) => string;
  onOpenRooms?: () => void;
  onOpenAcademic?: () => void;
}) {
  const [areaFilter, setAreaFilter] = useState("ALL");
  const [genderFilter, setGenderFilter] = useState("ALL");
  const [q, setQ] = useState("");

  const blocks = useMemo(() => data?.blocks ?? [], [data]);
  const totals = data?.totals ?? { blocks: 0, rooms: 0, beds: 0, acBeds: 0, occupied: 0 };
  const staff = data?.staffCounts ?? { wardens: 0, reps: 0, caretakers: 0 };
  const ops = data?.ops ?? {
    openIncidents: 0,
    pendingAssetRequests: 0,
    approvedAssetRequests: 0,
    pendingIssues: 0,
    upcomingMeetings: 0,
    sharedMeetings: 0,
  };
  const blockDetails = useMemo(() => data?.blockDetails ?? {}, [data]);
  const academicYears = data?.academicYears ?? [];
  const byCollegeEntries = useMemo(
    () => Object.entries(data?.byCollege ?? {}).sort((a, b) => b[1] - a[1]),
    [data],
  );

  const areas = useMemo(
    () => Array.from(new Set(blocks.map((b) => b.area?.trim()).filter((a): a is string => Boolean(a)))).sort(),
    [blocks],
  );
  const hasUnassignedArea = useMemo(() => blocks.some((b) => !b.area?.trim()), [blocks]);

  const boysCount = useMemo(() => blocks.filter((b) => b.gender === "BOYS").length, [blocks]);
  const girlsCount = useMemo(() => blocks.filter((b) => b.gender === "GIRLS").length, [blocks]);
  const totalAcBeds = totals.acBeds ?? blocks.reduce((n, b) => n + b.acBeds, 0);
  const pctOccupied = totals.beds > 0 ? Math.round((totals.occupied / totals.beds) * 100) : 0;
  const vacantBeds = Math.max(0, totals.beds - totals.occupied);

  const filteredBlocks = useMemo(() => {
    const text = q.trim().toLowerCase();
    return blocks.filter((b) => {
      if (areaFilter === "UNASSIGNED" && b.area?.trim()) return false;
      if (areaFilter !== "ALL" && areaFilter !== "UNASSIGNED" && b.area?.trim() !== areaFilter) return false;
      if (genderFilter !== "ALL" && b.gender !== genderFilter) return false;
      if (text) {
        const wNames = (blockDetails[b.id]?.wardenNames ?? []).join(" ");
        const hay = `${b.name} ${b.code} ${b.area ?? ""} ${wNames}`.toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
  }, [blocks, areaFilter, genderFilter, q, blockDetails]);

  const routeBase = mode === "admin" ? "/administration/hostel" : mode === "dcw" ? "/deputy-chief-warden" : "/warden";
  const repsHref = mode === "warden" ? "/warden/representatives" : `${routeBase}/wardens`;

  const actionItems = mode === "admin"
    ? [
        { label: "Pending Asset Approvals", count: ops.pendingAssetRequests, href: `${routeBase}/assets`, badgeVariant: ops.pendingAssetRequests > 0 ? "destructive" as const : "outline" as const },
        { label: "Open Incident Reports", count: ops.openIncidents, href: `${routeBase}/incidents`, badgeVariant: ops.openIncidents > 0 ? "destructive" as const : "outline" as const },
        { label: "Shared HR Meetings", count: ops.sharedMeetings, href: `${repsHref}?tab=rep-meetings`, badgeVariant: "outline" as const },
      ]
    : [
        { label: "Pending Student Issues", count: ops.pendingIssues, href: `${routeBase}/issues`, badgeVariant: ops.pendingIssues > 0 ? "destructive" as const : "outline" as const },
        { label: "Open Incident Reports", count: ops.openIncidents, href: `${routeBase}/incidents`, badgeVariant: ops.openIncidents > 0 ? "destructive" as const : "outline" as const },
        { label: "Asset Requests Pending", count: ops.pendingAssetRequests, href: `${routeBase}/assets`, badgeVariant: "outline" as const },
        { label: "Scheduled HR Meetings", count: ops.upcomingMeetings, href: `${repsHref}?tab=rep-meetings`, badgeVariant: "outline" as const },
      ];

  return (
    <div className="space-y-5">
      {/* Row 1: 4 KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <BedDouble className="h-3.5 w-3.5" /> Bed Occupancy
          </p>
          <p className="text-xl font-semibold">
            {totals.occupied} / {totals.beds}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {pctOccupied}% occupied · {vacantBeds} vacant
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5" /> Blocks &amp; Rooms
          </p>
          <p className="text-xl font-semibold">
            {totals.blocks} Blocks · {totals.rooms} Rooms
          </p>
          <p className="text-[11px] text-muted-foreground">
            {boysCount} Boys · {girlsCount} Girls · {totalAcBeds} AC beds
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" /> Hostel Staff &amp; Reps
          </p>
          <p className="text-xl font-semibold">
            {mode === "warden" ? `${staff.reps} HRs` : `${staff.wardens} Wardens`}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {staff.caretakers} Caretakers/Ayahs · {staff.reps} HRs
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5" /> {mode === "admin" ? "Pending Approvals & Incidents" : "Active Attention"}
          </p>
          <p className="text-xl font-semibold">
            {mode === "admin" ? ops.pendingAssetRequests + ops.openIncidents : ops.pendingIssues + ops.openIncidents}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {mode === "admin"
              ? `${ops.pendingAssetRequests} asset reqs · ${ops.openIncidents} open incidents`
              : `${ops.pendingIssues} student issues · ${ops.openIncidents} open incidents`}
          </p>
        </div>
      </div>

      {/* Row 2: 3 Summary Cards Strip */}
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-xl border bg-card p-4 space-y-2.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Students by College</p>
          {byCollegeEntries.length > 0 ? (
            <div className="space-y-1.5 text-xs">
              {byCollegeEntries.map(([id, count]) => (
                <div key={id} className="flex items-center justify-between gap-2">
                  <span className="font-medium text-sm truncate">{collegeName(id)}</span>
                  <Badge variant="secondary">{count}</Badge>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No allotted hostel students yet.</p>
          )}
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Academic Schedule</p>
            {onOpenAcademic && (
              <button
                type="button"
                onClick={onOpenAcademic}
                className="text-xs font-medium text-primary hover:underline inline-flex items-center"
              >
                {mode === "admin" ? "Manage" : "View All"}
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {academicYears.length > 0 ? (
            <div className="space-y-1.5 text-xs">
              {academicYears.slice(0, 3).map((e) => (
                <div key={e.id} className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">
                    {e.academicYear} · {e.collegeName}
                    {e.blockNames && e.blockNames.length > 0 ? ` (${e.blockNames.join(", ")})` : ""}
                  </span>
                  <span className="text-muted-foreground whitespace-nowrap">
                    {fmtDate(e.openDate)} – {fmtDate(e.closingDate)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
              <CalendarDays className="h-3.5 w-3.5" /> No academic dates set yet.
            </p>
          )}
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-2.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Operations &amp; Quick Links</p>
          <div className="space-y-1.5 text-xs">
            {actionItems.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 hover:bg-accent transition"
              >
                <span className="font-medium text-sm">{item.label}</span>
                <Badge variant={item.badgeVariant}>{item.count}</Badge>
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* Row 3: Filter Bar + Upgraded Block Cards */}
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3 flex-1 min-w-0">
          {areas.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="overview-filter-area" className="text-xs text-muted-foreground">Campus Area</Label>
              <Select value={areaFilter} onValueChange={setAreaFilter}>
                <SelectTrigger id="overview-filter-area" className="w-full sm:w-44 bg-background">
                  <SelectValue placeholder="All Areas" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Areas</SelectItem>
                  {areas.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
                  {hasUnassignedArea && <SelectItem value="UNASSIGNED">Unassigned</SelectItem>}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="overview-filter-gender" className="text-xs text-muted-foreground">Hostel For</Label>
            <Select value={genderFilter} onValueChange={setGenderFilter}>
              <SelectTrigger id="overview-filter-gender" className="w-full sm:w-40 bg-background">
                <SelectValue placeholder="All Blocks" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Blocks</SelectItem>
                <SelectItem value="BOYS">Boys</SelectItem>
                <SelectItem value="GIRLS">Girls</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 flex-1 min-w-[200px] sm:max-w-sm">
            <Label htmlFor="overview-filter-search" className="text-xs text-muted-foreground">Search Block</Label>
            <Input
              id="overview-filter-search"
              placeholder="Search block, code, area, or warden"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>

        {onOpenRooms && (
          <Button size="sm" variant="outline" onClick={onOpenRooms}>
            Manage Blocks &amp; Rooms
          </Button>
        )}
      </div>

      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {filteredBlocks.map((b) => {
          const det = blockDetails[b.id];
          const pct = b.beds ? Math.round((b.occupied / b.beds) * 100) : 0;
          const nonAcBeds = Math.max(0, b.beds - b.acBeds);
          return (
            <div key={b.id} className="rounded-xl border bg-card p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-base">{b.name}</p>
                  <p className="text-xs text-muted-foreground">
                    Code: {b.code} · {b.floors} floor{b.floors === 1 ? "" : "s"} · {b.rooms} room{b.rooms === 1 ? "" : "s"}
                  </p>
                  {(b.collegeIds ?? []).length > 0 && (
                    <p className="text-[11px] text-primary mt-0.5 truncate">
                      {(b.collegeIds ?? []).map((id) => collegeName(id)).join(", ")}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {b.area && <Badge variant="secondary">{b.area}</Badge>}
                  <Badge variant="outline">{b.gender === "BOYS" ? "Boys" : "Girls"}</Badge>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span>{b.occupied} of {b.beds} beds filled ({pct}%)</span>
                  <span className="text-muted-foreground">{b.acBeds} AC · {nonAcBeds} Non-AC</span>
                </div>
                <div className="h-2 rounded bg-muted">
                  <div className="h-2 rounded bg-primary" style={{ width: `${pct}%` }} />
                </div>
              </div>

              {det && (
                <div className="border-t pt-2 space-y-1.5 text-xs">
                  <p className="text-muted-foreground truncate">
                    <span className="font-medium text-foreground">Warden:</span>{" "}
                    {det.wardenNames.length > 0 ? det.wardenNames.join(", ") : "Unassigned"}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="text-[11px]">{det.caretakerCount} Caretakers/Ayahs</Badge>
                    <Badge variant="outline" className="text-[11px]">{det.repCount} HRs</Badge>
                    {det.openIncidents > 0 && (
                      <Badge variant="destructive" className="text-[11px]">{det.openIncidents} Incidents</Badge>
                    )}
                    {mode !== "admin" && det.pendingIssues > 0 && (
                      <Badge variant="destructive" className="text-[11px]">{det.pendingIssues} Issues</Badge>
                    )}
                    {mode === "admin" && det.pendingAssetRequests > 0 && (
                      <Badge variant="secondary" className="text-[11px]">{det.pendingAssetRequests} Asset Reqs</Badge>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {!filteredBlocks.length && !isError && (
          <p className="text-sm text-muted-foreground col-span-full">
            {isLoading
              ? "Loading hostel overview..."
              : blocks.length === 0
                ? "No hostel blocks yet."
                : "No hostel blocks match the selected filters."}
          </p>
        )}
      </div>
    </div>
  );
}
