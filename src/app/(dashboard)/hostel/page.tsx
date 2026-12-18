"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BedDouble,
  Building2,
  CalendarDays,
  ChevronRight,
  ClipboardCheck,
  MapPin,
  Phone,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/shared/PageHeader";
import { api } from "@/lib/theatre/client";
import type { CollegeHostelOverview } from "@/lib/hostel/server";
import type { HostelAcademicYearEntry, HostelIncidentReport } from "@/types/hostel";

type BlockMeta = {
  area: string;
  floors: number;
  rooms: number;
  acBeds: number;
  mineAc: number;
  mineNonAc: number;
  wardens: { uid: string; name: string; mobile: string; email: string }[];
  reps: { id: string; name: string; regdNo: string }[];
  openIncidents: number;
};

type AoDashboardRes = CollegeHostelOverview & {
  collegeName?: string;
  blockMeta?: Record<string, BlockMeta>;
  departmentCounts?: { department: string; allotted: number; unallotted: number }[];
  splitStats?: {
    totalHostellers: number;
    allottedCount: number;
    unallottedCount: number;
    acCount: number;
    nonAcCount: number;
    boysCount: number;
    girlsCount: number;
  };
  incidentsSummary?: { total: number; open: number; resolved: number };
  recentOpenIncidents?: HostelIncidentReport[];
  issuesSummary?: { total: number; pending: number; completed: number };
  academicDates?: HostelAcademicYearEntry[];
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtDateShort(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const mon = MONTHS[Number(m[2]) - 1];
  return mon ? `${m[3]} ${mon} ${m[1]}` : `${m[3]}-${m[2]}-${m[1]}`;
}

function studyYearLabel(y: number): string {
  if (y === 0) return "All Years";
  if (y === 1) return "1st Year";
  if (y === 2) return "2nd Year";
  if (y === 3) return "3rd Year";
  if (y === 4) return "4th Year";
  return `Year ${y}`;
}

export default function HostelDashboard() {
  const [areaFilter, setAreaFilter] = useState("");
  const [genderFilter, setGenderFilter] = useState<"" | "ALL" | "BOYS" | "GIRLS">("");
  const [q, setQ] = useState("");

  const ao = useQuery({
    queryKey: ["hostel-ao-summary"],
    refetchOnMount: "always",
    queryFn: () => api<AoDashboardRes>("/api/hostel/ao?summaryOnly=true"),
  });

  const data = ao.data;
  const blocks = useMemo(() => data?.blocks ?? [], [data]);
  const blockMeta = useMemo(() => data?.blockMeta ?? {}, [data]);
  const incidentsSummary = data?.incidentsSummary ?? { total: 0, open: 0, resolved: 0 };
  const recentOpenIncidents = data?.recentOpenIncidents ?? [];
  const issuesSummary = data?.issuesSummary ?? { total: 0, pending: 0, completed: 0 };
  const academicDates = data?.academicDates ?? [];
  const splitStats = data?.splitStats ?? {
    totalHostellers: (data?.totals.students ?? 0) + (data?.totals.unallotted ?? 0),
    allottedCount: data?.totals.students ?? 0,
    unallottedCount: data?.totals.unallotted ?? 0,
    acCount: 0,
    nonAcCount: 0,
    boysCount: 0,
    girlsCount: 0,
  };

  const totalHostellers = splitStats.totalHostellers;
  const acCount = splitStats.acCount;
  const nonAcCount = splitStats.nonAcCount;
  const boysCount = splitStats.boysCount;
  const girlsCount = splitStats.girlsCount;
  const activeBlocksWithMine = useMemo(() => blocks.filter((b) => b.mine > 0).length, [blocks]);

  const byDepartment = useMemo(
    () => (data?.departmentCounts ?? []).map((d) => [d.department, d.allotted] as [string, number]).filter(([, n]) => n > 0),
    [data?.departmentCounts],
  );

  const areas = useMemo(
    () =>
      Array.from(
        new Set(
          blocks
            .map((b) => blockMeta[b.id]?.area.trim() ?? "")
            .filter((a) => Boolean(a)),
        ),
      ).sort(),
    [blocks, blockMeta],
  );
  const hasUnassignedArea = useMemo(
    () => blocks.some((b) => !(blockMeta[b.id]?.area.trim() ?? "")),
    [blocks, blockMeta],
  );

  const filteredBlocks = useMemo(() => {
    const text = q.trim().toLowerCase();
    return blocks.filter((b) => {
      const meta = blockMeta[b.id];
      const area = meta?.area.trim() ?? "";
      if (areaFilter === "UNASSIGNED" && area) return false;
      if (areaFilter && areaFilter !== "ALL" && areaFilter !== "UNASSIGNED" && area !== areaFilter) return false;
      if (genderFilter && genderFilter !== "ALL" && b.gender !== genderFilter) return false;
      if (text) {
        const wNames = (meta?.wardens ?? []).map((w) => w.name).join(" ");
        const hay = `${b.name} ${area} ${wNames}`.toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
  }, [blocks, blockMeta, areaFilter, genderFilter, q]);

  return (
    <div className="space-y-5">
      <PageHeader
        title={data?.collegeName ? `Hostel — ${data.collegeName}` : "Hostel Overview"}
        description="Track your college's hostel residents, room occupancy, block wardens, incidents, and academic schedule."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/hostel/students">
              <Button size="sm" variant="outline">
                <Users className="h-4 w-4 mr-1.5" />
                Hostel Students ({splitStats.allottedCount})
              </Button>
            </Link>
            <Link href="/hostel/students?tab=incidents">
              <Button size="sm" variant={incidentsSummary.open > 0 ? "default" : "outline"}>
                <AlertCircle className="h-4 w-4 mr-1.5" />
                Incident Reports{incidentsSummary.open > 0 ? ` (${incidentsSummary.open} Open)` : ""}
              </Button>
            </Link>
          </div>
        }
      />

      {ao.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{ao.error instanceof Error ? ao.error.message : "Unable to load hostel overview."}</span>
          <Button size="sm" variant="outline" onClick={() => { void ao.refetch(); }}>Retry</Button>
        </div>
      )}

      {/* Row 1: 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" /> College Hostellers
          </p>
          <p className="text-xl font-semibold">{totalHostellers}</p>
          <p className="text-[11px] text-muted-foreground">
            {splitStats.allottedCount} allotted · {splitStats.unallottedCount} awaiting room
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <BedDouble className="h-3.5 w-3.5" /> Room &amp; Gender Split
          </p>
          <p className="text-xl font-semibold">{acCount} AC · {nonAcCount} Non-AC</p>
          <p className="text-[11px] text-muted-foreground">
            {boysCount} Boys · {girlsCount} Girls
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5" /> Incident Reports
          </p>
          <p className="text-xl font-semibold">{incidentsSummary.open} Open</p>
          <p className="text-[11px] text-muted-foreground">
            {incidentsSummary.total} total · {incidentsSummary.resolved} resolved
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <ClipboardCheck className="h-3.5 w-3.5" /> Issues &amp; Active Blocks
          </p>
          <p className="text-xl font-semibold">{issuesSummary.pending} Pending Issues</p>
          <p className="text-[11px] text-muted-foreground">
            {issuesSummary.completed} resolved · {blocks.length} block{blocks.length === 1 ? "" : "s"} ({activeBlocksWithMine} with students)
          </p>
        </div>
      </div>

      {/* Row 2: 3 Summary Cards Strip */}
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-xl border bg-card p-4 space-y-2.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Students by Department</p>
          {byDepartment.length > 0 ? (
            <div className="space-y-1.5 text-xs">
              {byDepartment.slice(0, 5).map(([dept, count]) => (
                <div key={dept} className="flex items-center justify-between gap-2">
                  <span className="font-medium text-sm truncate">{dept}</span>
                  <Badge variant="secondary">{count}</Badge>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No allotted college students in hostel yet.</p>
          )}
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-2.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Hostel Academic Schedule</p>
          {academicDates.length > 0 ? (
            <div className="space-y-1.5 text-xs">
              {academicDates.slice(0, 4).map((e) => (
                <div key={e.id} className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">
                    {e.academicYear} · {studyYearLabel(e.studyYear)}
                    {e.blockNames && e.blockNames.length > 0 ? ` (${e.blockNames.join(", ")})` : ""}
                  </span>
                  <span className="text-muted-foreground whitespace-nowrap">
                    {fmtDateShort(e.openDate)} – {fmtDateShort(e.closingDate)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
              <CalendarDays className="h-3.5 w-3.5" /> No academic dates set for your college yet.
            </p>
          )}
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-2.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Quick Access</p>
          <div className="space-y-1.5 text-xs">
            <Link href="/hostel/students" className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 hover:bg-accent transition">
              <span className="font-medium text-sm">Allotted Hostel Students</span>
              <Badge variant="outline">{splitStats.allottedCount}</Badge>
            </Link>
            <Link href="/hostel/students?tab=unallotted" className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 hover:bg-accent transition">
              <span className="font-medium text-sm">Awaiting Room Allotment</span>
              <Badge variant={splitStats.unallottedCount > 0 ? "secondary" : "outline"}>{splitStats.unallottedCount}</Badge>
            </Link>
            <Link href="/hostel/students?tab=incidents" className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 hover:bg-accent transition">
              <span className="font-medium text-sm">Open Incident Reports</span>
              <Badge variant={incidentsSummary.open > 0 ? "destructive" : "outline"}>{incidentsSummary.open}</Badge>
            </Link>
          </div>
        </div>
      </div>

      {/* Row 3: Recent Open Incidents (if any) */}
      {recentOpenIncidents.length > 0 && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold text-sm inline-flex items-center gap-1.5 text-destructive">
              <AlertCircle className="h-4 w-4" />
              Open Incident Reports Requiring Attention ({incidentsSummary.open})
            </p>
            <Link href="/hostel/students?tab=incidents" className="text-xs font-medium text-primary hover:underline inline-flex items-center">
              View &amp; Respond <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="grid gap-2.5 md:grid-cols-3">
            {recentOpenIncidents.map((inc) => (
              <div key={inc.id} className="rounded-lg border bg-card p-3 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm truncate">{inc.studentName}</span>
                  <Badge variant="outline">{inc.blockName}</Badge>
                </div>
                <p className="text-muted-foreground line-clamp-2">{inc.whatHappened}</p>
                <p className="text-[11px] text-muted-foreground">{fmtDateShort(inc.date)} · Room {inc.roomNo || "—"}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Row 4: Block Filter Bar + Upgraded Block Cards */}
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3 flex-1 min-w-0">
          {areas.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="ao-ov-area" className="text-xs text-muted-foreground">Campus Area</Label>
              <Select value={areaFilter} onValueChange={setAreaFilter}>
                <SelectTrigger id="ao-ov-area" className="h-9 w-full sm:w-44 bg-background">
                  <SelectValue placeholder="Select Campus Area" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Areas</SelectItem>
                  {areas.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
                  {hasUnassignedArea && <SelectItem value="UNASSIGNED">Unassigned Area</SelectItem>}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="ao-ov-gender" className="text-xs text-muted-foreground">Hostel For</Label>
            <Select value={genderFilter} onValueChange={(v) => setGenderFilter(v as typeof genderFilter)}>
              <SelectTrigger id="ao-ov-gender" className="h-9 w-full sm:w-40 bg-background">
                <SelectValue placeholder="Select Hostel For" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Blocks</SelectItem>
                <SelectItem value="BOYS">Boys</SelectItem>
                <SelectItem value="GIRLS">Girls</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 flex-1 min-w-[200px] sm:max-w-xs">
            <Label htmlFor="ao-ov-search" className="text-xs text-muted-foreground">Search Block / Warden</Label>
            <Input
              id="ao-ov-search"
              className="h-9 bg-background"
              placeholder="Search block, area, warden..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {filteredBlocks.map((b) => {
          const meta = blockMeta[b.id];
          const pct = b.beds > 0 ? Math.round((b.occupied / b.beds) * 100) : 0;
          const mineStats = { ac: meta?.mineAc ?? 0, nonAc: meta?.mineNonAc ?? 0 };

          return (
            <div key={b.id} className="rounded-xl border bg-card p-4 space-y-3 flex flex-col justify-between">
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-base flex items-center gap-1.5">
                      <Building2 className="h-4 w-4 text-primary shrink-0" />
                      <span>{b.name}</span>
                    </p>
                    {meta?.area && (
                      <p className="text-[11px] text-muted-foreground inline-flex items-center gap-1 mt-0.5">
                        <MapPin className="h-3 w-3" /> {meta.area}
                      </p>
                    )}
                  </div>
                  <Badge variant="outline">{b.gender === "BOYS" ? "Boys" : "Girls"}</Badge>
                </div>

                <div className="rounded-lg border bg-muted/20 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <span>
                    <strong className="text-sm text-foreground">{b.mine}</strong> of our student{b.mine === 1 ? "" : "s"}
                  </span>
                  {b.mine > 0 && (
                    <span className="text-muted-foreground">{mineStats.ac} AC · {mineStats.nonAc} Non-AC</span>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span>
                      <strong>{b.occupied}</strong> of {b.beds} total beds filled
                    </span>
                    <span className="font-medium text-muted-foreground">{pct}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-muted overflow-hidden">
                    <div className="h-2 rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
                  </div>
                  {meta && (
                    <p className="text-[11px] text-muted-foreground">
                      {meta.floors} floor{meta.floors === 1 ? "" : "s"} · {meta.rooms} rooms · {meta.acBeds} AC beds
                    </p>
                  )}
                </div>

                {meta && (
                  <div className="space-y-1.5 border-t pt-2.5 text-xs">
                    {meta.wardens.length > 0 ? (
                      <div className="space-y-1">
                        {meta.wardens.map((w) => (
                          <div key={w.uid} className="flex items-center justify-between gap-2">
                            <span className="truncate text-muted-foreground">
                              Warden: <strong className="text-foreground">{w.name}</strong>
                            </span>
                            {w.mobile && (
                              <a href={`tel:${w.mobile}`} className="text-primary hover:underline inline-flex items-center gap-1 shrink-0">
                                <Phone className="h-3 w-3" /> {w.mobile}
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-muted-foreground">No warden assigned yet.</p>
                    )}

                    {meta.reps.length > 0 && (
                      <p className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                        <ShieldCheck className="h-3 w-3 text-primary" />
                        <span>HR{meta.reps.length > 1 ? "s" : ""}: {meta.reps.map((r) => r.name).join(", ")}</span>
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  {meta && meta.openIncidents > 0 ? (
                    <Badge variant="destructive" className="text-[10px]">
                      {meta.openIncidents} Open Incident{meta.openIncidents === 1 ? "" : "s"}
                    </Badge>
                  ) : (
                    <span className="text-muted-foreground">No open incidents</span>
                  )}
                </div>
                <Link href="/hostel/students" className="font-medium text-primary hover:underline inline-flex items-center">
                  View Students <ChevronRight className="h-3 w-3" />
                </Link>
              </div>
            </div>
          );
        })}

        {!filteredBlocks.length && !ao.isError && (
          <div className="col-span-full rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            {ao.isLoading ? "Loading hostel blocks..." : blocks.length === 0 ? "No hostel blocks are assigned to or housing your college's students yet." : "No hostel blocks match the selected filters."}
          </div>
        )}
      </div>
    </div>
  );
}
