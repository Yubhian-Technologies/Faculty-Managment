"use client";

import { formatDate } from "@/lib/utils";
import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BedDouble,
  Building2,
  CalendarDays,
  ChevronRight,
  Eye,
  MapPin,
  Phone,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/shared/PageHeader";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CollegeIncidentReportsView } from "@/components/hostel/CollegeIncidentReportsView";
import type { CollegeHostelViewResponse } from "@/lib/hostel/collegeView";
import type { CollegeHostelStudentRow } from "@/lib/hostel/server";
import { withListBack } from "@/lib/listReturn";
import { api } from "@/lib/theatre/client";

const LIST_PATH = "/principal/hostel-students";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtDate(ms: number): string {
  return formatDate(new Date(ms));
}

function fmtDateShort(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const mon = MONTHS[Number(m[2]) - 1];
  return mon ? `${m[3]} ${mon} ${m[1]}` : `${m[3]}-${m[2]}-${m[1]}`;
}

function studyYearLabel(y: number | null): string {
  if (y === 0) return "All Years";
  if (y === 1) return "1st Year";
  if (y === 2) return "2nd Year";
  if (y === 3) return "3rd Year";
  if (y === 4) return "4th Year";
  return y ? `Year ${y}` : "—";
}

export default function PrincipalHostelStudentsPage() {
  const [tab, setTab] = useState<"allotted" | "unallotted" | "incidents">("allotted");
  const [blockFilter, setBlockFilter] = useState("");
  const [floorFilter, setFloorFilter] = useState("");
  const [acFilter, setAcFilter] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [yearFilter, setYearFilter] = useState("");
  const [genderFilter, setGenderFilter] = useState("");
  const [q, setQ] = useState("");
  const [detailsStudent, setDetailsStudent] = useState<CollegeHostelStudentRow | null>(null);

  const summaryQ = useQuery({
    queryKey: ["college", "hostel-students", "summary"],
    refetchOnMount: "always",
    queryFn: () => api<CollegeHostelViewResponse>("/api/college/hostel-students?summaryOnly=true"),
  });

  const [applied, setApplied] = useState({ block: "", floor: "", ac: "", dept: "", year: "", gender: "", q: "" });
  const ap = applied;
  const draftReady = Boolean(blockFilter || floorFilter || acFilter || deptFilter || yearFilter || (tab === "unallotted" && genderFilter) || q.trim().length >= 2);
  const loadList = () =>
    setApplied({ block: blockFilter, floor: floorFilter, ac: acFilter, dept: deptFilter, year: yearFilter, gender: genderFilter, q });
  const qTrim = applied.q.trim();
  const hasAllottedFilter =
    tab === "allotted" &&
    Boolean(ap.block || ap.floor || ap.ac || ap.dept || ap.year || qTrim.length >= 2);
  const hasUnallottedFilter =
    tab === "unallotted" &&
    Boolean(ap.gender || ap.dept || ap.year || qTrim.length >= 2);
  const hasStudentFilter = hasAllottedFilter || hasUnallottedFilter;

  const filterQueryString = useMemo(() => {
    const p = new URLSearchParams();
    p.set("tab", tab === "unallotted" ? "unallotted" : "allotted");
    if (ap.block && ap.block !== "ALL") p.set("blockId", ap.block);
    if (ap.floor && ap.floor !== "ALL") p.set("floor", ap.floor);
    if (ap.ac && ap.ac !== "ALL") p.set("ac", ap.ac);
    if (ap.dept && ap.dept !== "ALL") p.set("department", ap.dept);
    if (ap.year && ap.year !== "ALL") p.set("year", ap.year);
    if (ap.gender && ap.gender !== "ALL") p.set("gender", ap.gender);
    if (qTrim.length >= 2) p.set("q", qTrim);
    p.set("limit", "300");
    return p.toString();
  }, [tab, ap.block, ap.floor, ap.ac, ap.dept, ap.year, ap.gender, qTrim]);

  const filteredQ = useQuery({
    queryKey: ["college", "hostel-students", "filtered", filterQueryString],
    enabled: hasStudentFilter,
    queryFn: () => api<CollegeHostelViewResponse>(`/api/college/hostel-students?${filterQueryString}`),
  });

  const data = summaryQ.data;
  const error = summaryQ.error ?? filteredQ.error;
  const blocks = useMemo(() => data?.blocks ?? [], [data]);
  const blockMeta = useMemo(() => data?.blockMeta ?? {}, [data]);
  const blocksWithStudents = blocks;
  const departments = useMemo(() => data?.departments ?? [], [data]);
  const departmentCounts = useMemo(
    () => (data?.departmentCounts ?? []).filter((d) => d.allotted > 0),
    [data],
  );
  const academicDates = data?.academicDates ?? [];
  const incidentsSummary = data?.incidentsSummary ?? { total: 0, open: 0, resolved: 0 };
  const splitStats = data?.splitStats ?? {
    totalHostellers: (data?.totals.students ?? 0) + (data?.totals.unallotted ?? 0),
    allottedCount: data?.totals.students ?? 0,
    unallottedCount: data?.totals.unallotted ?? 0,
    acCount: 0,
    nonAcCount: 0,
    boysCount: 0,
    girlsCount: 0,
  };

  const floors = useMemo(() => {
    if (blockFilter && blockFilter !== "ALL") {
      return data?.floorsByBlock?.[blockFilter] ?? [];
    }
    return data?.floors ?? [];
  }, [data, blockFilter]);

  const query = qTrim.toLowerCase();
  const allottedRows = useMemo(
    () =>
      hasAllottedFilter
        ? (filteredQ.data?.students ?? [])
            .filter((s) => {
              if (ap.block && ap.block !== "ALL" && s.blockId !== ap.block) return false;
              if (ap.floor && ap.floor !== "ALL" && String(s.floor) !== ap.floor) return false;
              if (ap.ac === "AC" && !s.ac) return false;
              if (ap.ac === "NON_AC" && s.ac) return false;
              if (ap.dept && ap.dept !== "ALL" && s.department !== ap.dept) return false;
              if (ap.year && ap.year !== "ALL" && String(s.year) !== ap.year) return false;
              if (query && !`${s.name} ${s.regdNo} ${s.room} ${s.block} ${s.department} ${s.mobileNo ?? ""}`.toLowerCase().includes(query)) {
                return false;
              }
              return true;
            })
            .sort(
              (a, b) =>
                a.block.localeCompare(b.block, undefined, { numeric: true }) ||
                a.room.localeCompare(b.room, undefined, { numeric: true }) ||
                a.bedNo - b.bedNo,
            )
        : [],
    [hasAllottedFilter, filteredQ.data, ap.block, ap.floor, ap.ac, ap.dept, ap.year, query],
  );

  const unallottedRows = useMemo(
    () =>
      hasUnallottedFilter
        ? (filteredQ.data?.unallotted ?? []).filter((s) => {
            if (ap.gender && ap.gender !== "ALL" && s.gender.trim().toLowerCase() !== ap.gender.toLowerCase()) {
              return false;
            }
            if (ap.dept && ap.dept !== "ALL" && s.department !== ap.dept) return false;
            if (ap.year && ap.year !== "ALL" && String(s.year) !== ap.year) return false;
            if (query && !`${s.name} ${s.regdNo} ${s.department} ${s.course}`.toLowerCase().includes(query)) {
              return false;
            }
            return true;
          })
        : [],
    [hasUnallottedFilter, filteredQ.data, ap.gender, ap.dept, ap.year, query],
  );

  const hasActiveFilters = Boolean(
    blockFilter || floorFilter || acFilter || deptFilter || yearFilter || genderFilter || qTrim !== "",
  );

  const clearFilters = () => {
    setBlockFilter("");
    setFloorFilter("");
    setAcFilter("");
    setDeptFilter("");
    setYearFilter("");
    setGenderFilter("");
    setQ("");
    setApplied({ block: "", floor: "", ac: "", dept: "", year: "", gender: "", q: "" });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={data?.collegeName ? `Hostel Students — ${data.collegeName}` : "Hostel Students"}
        description="Track your college's hostel residents, block occupancy, room breakdown, academic schedule, and incident reports."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/principal/students">All Students</Link>
          </Button>
        }
      />

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{error instanceof Error ? error.message : "Unable to load hostel students."}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void summaryQ.refetch();
              if (hasStudentFilter) void filteredQ.refetch();
            }}
          >
            Retry
          </Button>
        </div>
      )}

      {/* Row 1: 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" /> College Hostellers
          </p>
          <p className="text-xl font-semibold">{splitStats.totalHostellers}</p>
          <p className="text-[11px] text-muted-foreground">
            {splitStats.allottedCount} allotted · {splitStats.unallottedCount} awaiting room
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <BedDouble className="h-3.5 w-3.5" /> Room &amp; Gender Split
          </p>
          <p className="text-xl font-semibold">
            {splitStats.acCount} AC · {splitStats.nonAcCount} Non-AC
          </p>
          <p className="text-[11px] text-muted-foreground">
            {splitStats.boysCount} Boys · {splitStats.girlsCount} Girls
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5" /> Hostel Blocks
          </p>
          <p className="text-xl font-semibold">{blocks.length} Active</p>
          <p className="text-[11px] text-muted-foreground">
            {blocks.filter((b) => b.mine > 0).length} with allotted students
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
      </div>

      {/* Row 2: Department & Schedule Summary Strip */}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border bg-card p-4 space-y-2.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Students by Department</p>
          {departmentCounts.length > 0 ? (
            <div className="space-y-1.5 text-xs">
              {departmentCounts.slice(0, 5).map((d) => (
                <div key={d.department} className="flex items-center justify-between gap-2">
                  <span className="font-medium text-sm truncate">{d.department}</span>
                  <Badge variant="secondary">{d.allotted}</Badge>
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
      </div>

      {/* Row 3: Upgraded Block Cards */}
      {blocksWithStudents.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {blocksWithStudents.map((b) => {
            const meta = blockMeta[b.id];
            const pct = b.beds > 0 ? Math.round((b.occupied / b.beds) * 100) : 0;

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
                    {meta && (
                      <span className="text-muted-foreground">{meta.mineAc} AC · {meta.mineNonAc} Non-AC</span>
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
                  <div>
                    {meta && meta.openIncidents > 0 ? (
                      <Badge variant="destructive" className="text-[10px]">
                        {meta.openIncidents} Open Incident{meta.openIncidents === 1 ? "" : "s"}
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground">No open incidents</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTab("allotted");
                      setBlockFilter(b.id);
                      setFloorFilter("");
                    }}
                    className="font-medium text-primary hover:underline inline-flex items-center"
                  >
                    View Block Students <ChevronRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Row 4: Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={tab === "allotted" ? "default" : "outline"} onClick={() => setTab("allotted")}>
          Allotted ({splitStats.allottedCount})
        </Button>
        <Button size="sm" variant={tab === "unallotted" ? "default" : "outline"} onClick={() => setTab("unallotted")}>
          Awaiting Allotment ({splitStats.unallottedCount})
        </Button>
        <Button size="sm" variant={tab === "incidents" ? "default" : "outline"} onClick={() => setTab("incidents")}>
          Incident Reports{incidentsSummary.open > 0 ? ` (${incidentsSummary.open} Open)` : ` (${incidentsSummary.total})`}
        </Button>
      </div>

      {tab === "incidents" ? (
        <CollegeIncidentReportsView
          blocks={blocksWithStudents.map((b) => ({ id: b.id, name: b.name }))}
          studentHref={(r, sid) => withListBack(`/principal/students/${sid ?? r.studentId}`, LIST_PATH, LIST_PATH)}
        />
      ) : (
        <>
          {/* Row 5: Structured Filter Bar (nothing pre-filled) */}
          <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
            {tab === "allotted" && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="ph-block" className="text-xs text-muted-foreground">Hostel Block</Label>
                  <Select value={blockFilter} onValueChange={(v) => { setBlockFilter(v); setFloorFilter(""); }}>
                    <SelectTrigger id="ph-block" className="h-9 w-full sm:w-44 bg-background">
                      <SelectValue placeholder="Select Hostel Block" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Blocks</SelectItem>
                      {blocksWithStudents.map((b) => (
                        <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ph-floor" className="text-xs text-muted-foreground">Floor</Label>
                  <Select value={floorFilter} onValueChange={setFloorFilter}>
                    <SelectTrigger id="ph-floor" className="h-9 w-full sm:w-36 bg-background">
                      <SelectValue placeholder="Select Floor" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Floors</SelectItem>
                      {floors.map((f) => (
                        <SelectItem key={f} value={String(f)}>{f === 0 ? "Ground Floor" : `Floor ${f}`}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ph-ac" className="text-xs text-muted-foreground">Room Type</Label>
                  <Select value={acFilter} onValueChange={setAcFilter}>
                    <SelectTrigger id="ph-ac" className="h-9 w-full sm:w-36 bg-background">
                      <SelectValue placeholder="Select Room Type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Types</SelectItem>
                      <SelectItem value="AC">AC</SelectItem>
                      <SelectItem value="NON_AC">Non-AC</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}

            {tab === "unallotted" && (
              <div className="space-y-1.5">
                <Label htmlFor="ph-gender" className="text-xs text-muted-foreground">Gender</Label>
                <Select value={genderFilter} onValueChange={setGenderFilter}>
                  <SelectTrigger id="ph-gender" className="h-9 w-full sm:w-36 bg-background">
                    <SelectValue placeholder="Select Gender" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Genders</SelectItem>
                    <SelectItem value="Male">Boys</SelectItem>
                    <SelectItem value="Female">Girls</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            {departments.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="ph-dept" className="text-xs text-muted-foreground">Department</Label>
                <Select value={deptFilter} onValueChange={setDeptFilter}>
                  <SelectTrigger id="ph-dept" className="h-9 w-full sm:w-44 bg-background">
                    <SelectValue placeholder="Select Department" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Departments</SelectItem>
                    {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="ph-year" className="text-xs text-muted-foreground">Study Year</Label>
              <Select value={yearFilter} onValueChange={setYearFilter}>
                <SelectTrigger id="ph-year" className="h-9 w-full sm:w-36 bg-background">
                  <SelectValue placeholder="Select Year" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Years</SelectItem>
                  <SelectItem value="1">1st Year</SelectItem>
                  <SelectItem value="2">2nd Year</SelectItem>
                  <SelectItem value="3">3rd Year</SelectItem>
                  <SelectItem value="4">4th Year</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5 flex-1 min-w-[200px] sm:max-w-xs">
              <Label htmlFor="ph-search" className="text-xs text-muted-foreground">Search</Label>
              <Input
                id="ph-search"
                className="h-9 bg-background"
                placeholder="Search name, Regd. No, room, mobile..."
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>

            <div className="ml-auto flex items-center gap-2">
              {hasActiveFilters && (
                <Button size="sm" variant="ghost" className="h-9" onClick={clearFilters}>
                  Clear Filters
                </Button>
              )}
              <Button size="sm" className="h-9" disabled={!draftReady} onClick={loadList}>
                {hasStudentFilter ? "Apply Filters" : "Load"}
              </Button>
            </div>
          </div>

          {/* Row 6: Lazy Students Table */}
          {tab === "allotted" ? (
            !hasAllottedFilter ? (
              <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
                No Students Loaded. Set a filter above, then choose Load.
              </div>
            ) : (
              <div className="rounded-xl border bg-card overflow-hidden">
                <div className="flex items-center justify-between px-4 py-2.5 border-b bg-muted/20 text-xs text-muted-foreground">
                  <span>
                    Showing <strong className="text-foreground">{allottedRows.length}</strong> of{" "}
                    {filteredQ.data?.totalMatchingStudents ?? allottedRows.length} matching student
                    {(filteredQ.data?.totalMatchingStudents ?? allottedRows.length) === 1 ? "" : "s"}
                    {(filteredQ.data?.totalMatchingStudents ?? 0) > 300 ? " (first 300 — narrow filters for more)" : ""}
                  </span>
                  <span>Sorted by Block · Room · Bed</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left bg-muted/40">
                        <th className="p-2.5">Regd. No</th>
                        <th className="p-2.5">Student Name</th>
                        <th className="p-2.5">Dept / Year</th>
                        <th className="p-2.5">Block</th>
                        <th className="p-2.5">Room &amp; Floor</th>
                        <th className="p-2.5">Bed &amp; Type</th>
                        <th className="p-2.5">Mobile</th>
                        <th className="p-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {allottedRows.map((s) => (
                        <tr key={s.studentId} className="border-b last:border-0 hover:bg-muted/20">
                          <td className="p-2.5 whitespace-nowrap">{s.regdNo || "—"}</td>
                          <td className="p-2.5">
                            <Link
                              href={withListBack(`/principal/students/${s.studentId}`, LIST_PATH, LIST_PATH)}
                              className="font-medium text-primary hover:underline"
                            >
                              {s.name}
                            </Link>
                          </td>
                          <td className="p-2.5 text-xs text-muted-foreground">
                            {[s.department || s.course, studyYearLabel(s.year)].filter((x) => x && x !== "—").join(" · ") || "—"}
                          </td>
                          <td className="p-2.5 whitespace-nowrap">{s.block || "—"}</td>
                          <td className="p-2.5 whitespace-nowrap">
                            <span className="font-medium">{s.room || "—"}</span>
                            {typeof s.floor === "number" && (
                              <span className="text-xs text-muted-foreground ml-1.5">
                                ({s.floor === 0 ? "Ground" : `Floor ${s.floor}`})
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 whitespace-nowrap">
                            <span className="mr-1.5">Bed {s.bedNo}</span>
                            <Badge variant="outline" className="text-[11px]">{s.ac ? "AC" : "Non-AC"}</Badge>
                          </td>
                          <td className="p-2.5 whitespace-nowrap text-xs">
                            {s.mobileNo ? (
                              <a href={`tel:${s.mobileNo}`} className="text-primary hover:underline inline-flex items-center gap-1">
                                <Phone className="h-3 w-3" /> {s.mobileNo}
                              </a>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="p-2.5 text-right whitespace-nowrap">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2.5 text-xs"
                              onClick={() => setDetailsStudent(s)}
                            >
                              <Eye className="h-3.5 w-3.5 mr-1" />
                              Details
                            </Button>
                          </td>
                        </tr>
                      ))}
                      {!allottedRows.length && (
                        <tr>
                          <td className="p-6 text-center text-muted-foreground" colSpan={8}>
                            {filteredQ.isLoading
                              ? "Loading hostel students..."
                              : "No hostel students match the selected filters."}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          ) : !hasUnallottedFilter ? (
            <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
              No Hostellers Loaded. Set a filter above, then choose Load.
            </div>
          ) : (
            <div className="rounded-xl border bg-card overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b bg-muted/20 text-xs text-muted-foreground">
                <span>
                  Showing <strong className="text-foreground">{unallottedRows.length}</strong> of{" "}
                  {filteredQ.data?.totalMatchingUnallotted ?? unallottedRows.length} matching unallotted hosteller
                  {(filteredQ.data?.totalMatchingUnallotted ?? unallottedRows.length) === 1 ? "" : "s"}
                  {(filteredQ.data?.totalMatchingUnallotted ?? 0) > 300 ? " (first 300 — narrow filters for more)" : ""}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left bg-muted/40">
                      <th className="p-2.5">Regd. No</th>
                      <th className="p-2.5">Student Name</th>
                      <th className="p-2.5">Gender</th>
                      <th className="p-2.5">Department / Course</th>
                      <th className="p-2.5">Year &amp; Section</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unallottedRows.map((s) => (
                      <tr key={s.studentId} className="border-b last:border-0 hover:bg-muted/20">
                        <td className="p-2.5 whitespace-nowrap">{s.regdNo || "—"}</td>
                        <td className="p-2.5">
                          <Link
                            href={withListBack(`/principal/students/${s.studentId}`, LIST_PATH, LIST_PATH)}
                            className="font-medium text-primary hover:underline"
                          >
                            {s.name}
                          </Link>
                        </td>
                        <td className="p-2.5"><Badge variant="outline">{s.gender || "—"}</Badge></td>
                        <td className="p-2.5 text-xs text-muted-foreground">
                          {[s.course, s.department].filter(Boolean).join(" · ") || "—"}
                        </td>
                        <td className="p-2.5 text-xs text-muted-foreground">
                          {[studyYearLabel(s.year), s.section ? `Sec ${s.section}` : null].filter((x) => x && x !== "—").join(" · ") || "—"}
                        </td>
                      </tr>
                    ))}
                    {!unallottedRows.length && (
                      <tr>
                        <td className="p-6 text-center text-muted-foreground" colSpan={5}>
                          {filteredQ.isLoading
                            ? "Loading unallotted hostellers..."
                            : "No unallotted students match the selected filters."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {detailsStudent && (
        <Dialog open onOpenChange={(o) => !o && setDetailsStudent(null)}>
          <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="pr-6">{detailsStudent.name}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{detailsStudent.block}</Badge>
                <Badge variant="secondary">Room {detailsStudent.room} · Bed {detailsStudent.bedNo}</Badge>
                <Badge variant="outline">{detailsStudent.ac ? "AC" : "Non-AC"}</Badge>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-xl border bg-muted/20 p-3">
                <div>
                  <p className="text-muted-foreground">Regd. No</p>
                  <p className="font-semibold text-sm mt-0.5">{detailsStudent.regdNo || "—"}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Gender</p>
                  <p className="font-semibold text-sm mt-0.5">{detailsStudent.gender || "—"}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Course &amp; Department</p>
                  <p className="font-semibold text-sm mt-0.5">
                    {[detailsStudent.course, detailsStudent.department].filter(Boolean).join(" · ") || "—"}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Year &amp; Section</p>
                  <p className="font-semibold text-sm mt-0.5">
                    {[studyYearLabel(detailsStudent.year), detailsStudent.section ? `Sec ${detailsStudent.section}` : null].filter((x) => x && x !== "—").join(" · ") || "—"}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Floor</p>
                  <p className="font-semibold text-sm mt-0.5">
                    {detailsStudent.floor === 0 ? "Ground Floor" : detailsStudent.floor ? `Floor ${detailsStudent.floor}` : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Allotted On</p>
                  <p className="font-semibold text-sm mt-0.5">{fmtDate(detailsStudent.sinceMs)}</p>
                </div>
                {detailsStudent.mobileNo && (
                  <div className="col-span-2">
                    <p className="text-muted-foreground">Mobile Number</p>
                    <a href={`tel:${detailsStudent.mobileNo}`} className="font-semibold text-sm text-primary hover:underline inline-flex items-center gap-1 mt-0.5">
                      <Phone className="h-3.5 w-3.5" /> {detailsStudent.mobileNo}
                    </a>
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <Button size="sm" variant="outline" asChild>
                  <Link href={withListBack(`/principal/students/${detailsStudent.studentId}`, LIST_PATH, LIST_PATH)}>
                    View Full Student Profile
                  </Link>
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
