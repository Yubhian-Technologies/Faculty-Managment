"use client";

import { formatDate } from "@/lib/utils";
import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, BedDouble, Building2, Eye, Phone, Users } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { istDateKey } from "@/lib/attendance/istTime";
import { HOSTEL_ATTENDANCE_ENABLED } from "@/lib/hostel/rules";
import { api } from "@/lib/theatre/client";
import type { CollegeHostelOverview, CollegeHostelStudentRow } from "@/lib/hostel/server";
import { CollegeIncidentReportsView } from "@/components/hostel/CollegeIncidentReportsView";
import type { HostelAttendanceRecord } from "@/types/hostel";

type AoStudentWithRecord = CollegeHostelStudentRow & { record?: HostelAttendanceRecord | null };

type AttResp = {
  date: string;
  rows: AoStudentWithRecord[];
  summary: { total: number; inCount: number; outCount: number; unmarkedCount: number };
};

type AoExtendedResp = CollegeHostelOverview & {
  departments?: string[];
  floors?: number[];
  floorsByBlock?: Record<string, number[]>;
  totalMatchingStudents?: number;
  totalMatchingUnallotted?: number;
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
};

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
}

function fmtDate(ms: number): string {
  return formatDate(new Date(ms));
}

function yearLabel(y: number | null): string {
  if (y === 1) return "1st Year";
  if (y === 2) return "2nd Year";
  if (y === 3) return "3rd Year";
  if (y === 4) return "4th Year";
  return y ? `Year ${y}` : "—";
}

function HostelStudentsContent() {
  const searchParams = useSearchParams();
  const urlTab = searchParams.get("tab");
  const parsedUrlTab = urlTab === "incidents" || urlTab === "unallotted" || urlTab === "students" ? urlTab : null;
  const [tab, setTab] = useState<"students" | "unallotted" | "incidents">(parsedUrlTab ?? "students");
  const [prevUrlTab, setPrevUrlTab] = useState(parsedUrlTab);
  if (parsedUrlTab !== prevUrlTab) {
    setPrevUrlTab(parsedUrlTab);
    if (parsedUrlTab) setTab(parsedUrlTab);
  }

  const [blockFilter, setBlockFilter] = useState("");
  const [floorFilter, setFloorFilter] = useState("");
  const [acFilter, setAcFilter] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [yearFilter, setYearFilter] = useState("");
  const [genderFilter, setGenderFilter] = useState("");
  const [q, setQ] = useState("");
  const [date, setDate] = useState(() => istDateKey());
  const [detailsStudent, setDetailsStudent] = useState<AoStudentWithRecord | null>(null);

  const aoSummary = useQuery({
    queryKey: ["hostel-ao-summary"],
    refetchOnMount: "always",
    queryFn: () => api<AoExtendedResp>("/api/hostel/ao?summaryOnly=true"),
  });

  const [applied, setApplied] = useState({ block: "", floor: "", ac: "", dept: "", year: "", gender: "", q: "" });
  const ap = applied;
  const draftReady = Boolean(blockFilter || floorFilter || acFilter || deptFilter || yearFilter || (tab === "unallotted" && genderFilter) || q.trim().length >= 2);
  const loadList = () =>
    setApplied({ block: blockFilter, floor: floorFilter, ac: acFilter, dept: deptFilter, year: yearFilter, gender: genderFilter, q });
  const qTrim = applied.q.trim();
  const hasAllottedQuery =
    tab === "students" &&
    Boolean(ap.block || ap.floor || ap.ac || ap.dept || ap.year || qTrim.length >= 2);
  const hasUnallottedQuery =
    tab === "unallotted" &&
    Boolean(ap.gender || ap.dept || ap.year || qTrim.length >= 2);
  const hasStudentQuery = hasAllottedQuery || hasUnallottedQuery;

  const aoParams = useMemo(() => {
    const p = new URLSearchParams();
    p.set("tab", tab === "unallotted" ? "unallotted" : "students");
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

  const aoFiltered = useQuery({
    queryKey: ["hostel-ao-filtered", aoParams],
    enabled: hasStudentQuery && !(HOSTEL_ATTENDANCE_ENABLED && tab === "students"),
    queryFn: () => api<AoExtendedResp>(`/api/hostel/ao?${aoParams}`),
  });

  const att = useQuery({
    queryKey: ["hostel-ao-attendance", date],
    enabled: HOSTEL_ATTENDANCE_ENABLED && hasAllottedQuery,
    queryFn: () => api<AttResp>(`/api/hostel/ao/attendance?date=${encodeURIComponent(date)}`),
  });

  const allottedSource: AoStudentWithRecord[] = useMemo(
    () => (hasAllottedQuery ? (HOSTEL_ATTENDANCE_ENABLED ? (att.data?.rows ?? []) : (aoFiltered.data?.students ?? [])) : []),
    [hasAllottedQuery, aoFiltered.data, att.data],
  );
  const unallottedSource = useMemo(
    () => (hasUnallottedQuery ? (aoFiltered.data?.unallotted ?? []) : []),
    [hasUnallottedQuery, aoFiltered.data],
  );
  const blocks = useMemo(() => aoSummary.data?.blocks ?? [], [aoSummary.data]);
  const blocksWithStudents = blocks;

  const departments = useMemo(() => aoSummary.data?.departments ?? [], [aoSummary.data]);

  const floors = useMemo(() => {
    if (blockFilter && blockFilter !== "ALL") {
      return aoSummary.data?.floorsByBlock?.[blockFilter] ?? [];
    }
    return aoSummary.data?.floors ?? [];
  }, [aoSummary.data, blockFilter]);

  const splitStats = aoSummary.data?.splitStats ?? {
    totalHostellers: (aoSummary.data?.totals.students ?? 0) + (aoSummary.data?.totals.unallotted ?? 0),
    allottedCount: aoSummary.data?.totals.students ?? 0,
    unallottedCount: aoSummary.data?.totals.unallotted ?? 0,
    acCount: 0,
    nonAcCount: 0,
    boysCount: 0,
    girlsCount: 0,
  };
  const incidentsSummary = aoSummary.data?.incidentsSummary ?? { total: 0, open: 0, resolved: 0 };

  const filteredAllotted = useMemo(() => {
    if (!hasAllottedQuery) return [];
    const text = qTrim.toLowerCase();
    return allottedSource
      .filter((s) => {
        if (ap.block && ap.block !== "ALL" && s.blockId !== ap.block) return false;
        if (ap.floor && ap.floor !== "ALL" && String(s.floor) !== ap.floor) return false;
        if (ap.ac === "AC" && !s.ac) return false;
        if (ap.ac === "NON_AC" && s.ac) return false;
        if (ap.dept && ap.dept !== "ALL" && s.department !== ap.dept) return false;
        if (ap.year && ap.year !== "ALL" && String(s.year) !== ap.year) return false;
        if (text) {
          const hay = `${s.name} ${s.regdNo} ${s.block} ${s.room} ${s.department} ${s.course} ${s.mobileNo ?? ""}`.toLowerCase();
          if (!hay.includes(text)) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          a.block.localeCompare(b.block, undefined, { numeric: true }) ||
          a.room.localeCompare(b.room, undefined, { numeric: true }) ||
          a.bedNo - b.bedNo,
      );
  }, [hasAllottedQuery, allottedSource, ap.block, ap.floor, ap.ac, ap.dept, ap.year, qTrim]);

  const filteredUnallotted = useMemo(() => {
    if (!hasUnallottedQuery) return [];
    const text = qTrim.toLowerCase();
    return unallottedSource.filter((s) => {
      if (ap.gender && ap.gender !== "ALL" && s.gender.trim().toLowerCase() !== ap.gender.toLowerCase()) return false;
      if (ap.dept && ap.dept !== "ALL" && s.department !== ap.dept) return false;
      if (ap.year && ap.year !== "ALL" && String(s.year) !== ap.year) return false;
      if (text) {
        const hay = `${s.name} ${s.regdNo} ${s.department} ${s.course}`.toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
  }, [hasUnallottedQuery, unallottedSource, ap.gender, ap.dept, ap.year, qTrim]);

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

  const summary = att.data?.summary ?? { total: 0, inCount: 0, outCount: 0, unmarkedCount: 0 };
  const isLoading = HOSTEL_ATTENDANCE_ENABLED && tab === "students" ? att.isLoading : aoFiltered.isLoading;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Hostel Students"
        description={
          HOSTEL_ATTENDANCE_ENABLED
            ? "College students living in the hostel, room allotments, daily attendance, and incident reports."
            : "College students living in the hostel, room allotments, and daily incident reports."
        }
      />

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" /> Allotted Students
          </p>
          <p className="text-xl font-semibold">{splitStats.allottedCount}</p>
          <p className="text-[11px] text-muted-foreground">{splitStats.acCount} AC · {splitStats.nonAcCount} Non-AC beds</p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <BedDouble className="h-3.5 w-3.5" /> Awaiting Room
          </p>
          <p className="text-xl font-semibold">{splitStats.unallottedCount}</p>
          <p className="text-[11px] text-muted-foreground">Hostellers without bed yet</p>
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
          <p className="text-[11px] text-muted-foreground">{incidentsSummary.total} total reports</p>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant={tab === "students" ? "default" : "outline"} onClick={() => setTab("students")}>
            Allotted Students ({splitStats.allottedCount})
          </Button>
          <Button size="sm" variant={tab === "unallotted" ? "default" : "outline"} onClick={() => setTab("unallotted")}>
            Awaiting Room ({splitStats.unallottedCount})
          </Button>
          <Button size="sm" variant={tab === "incidents" ? "default" : "outline"} onClick={() => setTab("incidents")}>
            Incident Reports{incidentsSummary.open > 0 ? ` (${incidentsSummary.open} Open)` : ` (${incidentsSummary.total})`}
          </Button>
        </div>

        {tab === "students" && HOSTEL_ATTENDANCE_ENABLED && (
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge variant="outline">Total: {summary.total}</Badge>
            <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">In: {summary.inCount}</Badge>
            <Badge variant="destructive">Out: {summary.outCount}</Badge>
            <Badge variant="secondary">Unmarked: {summary.unmarkedCount}</Badge>
          </div>
        )}
      </div>

      {tab === "incidents" ? (
        <CollegeIncidentReportsView blocks={blocksWithStudents.map((b) => ({ id: b.id, name: b.name }))} />
      ) : (
        <>
          {/* Structured Filter Bar */}
          <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
            {tab === "students" && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="hs-block" className="text-xs text-muted-foreground">Hostel Block</Label>
                  <Select value={blockFilter} onValueChange={(v) => { setBlockFilter(v); setFloorFilter(""); }}>
                    <SelectTrigger id="hs-block" className="h-9 w-full sm:w-44 bg-background">
                      <SelectValue placeholder="Select Hostel Block" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Blocks</SelectItem>
                      {blocksWithStudents.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="hs-floor" className="text-xs text-muted-foreground">Floor</Label>
                  <Select value={floorFilter} onValueChange={setFloorFilter}>
                    <SelectTrigger id="hs-floor" className="h-9 w-full sm:w-36 bg-background">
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
                  <Label htmlFor="hs-ac" className="text-xs text-muted-foreground">Room Type</Label>
                  <Select value={acFilter} onValueChange={setAcFilter}>
                    <SelectTrigger id="hs-ac" className="h-9 w-full sm:w-36 bg-background">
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
                <Label htmlFor="hs-gender" className="text-xs text-muted-foreground">Gender</Label>
                <Select value={genderFilter} onValueChange={setGenderFilter}>
                  <SelectTrigger id="hs-gender" className="h-9 w-full sm:w-36 bg-background">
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
                <Label htmlFor="hs-dept" className="text-xs text-muted-foreground">Department</Label>
                <Select value={deptFilter} onValueChange={setDeptFilter}>
                  <SelectTrigger id="hs-dept" className="h-9 w-full sm:w-44 bg-background">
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
              <Label htmlFor="hs-year" className="text-xs text-muted-foreground">Study Year</Label>
              <Select value={yearFilter} onValueChange={setYearFilter}>
                <SelectTrigger id="hs-year" className="h-9 w-full sm:w-36 bg-background">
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

            {tab === "students" && HOSTEL_ATTENDANCE_ENABLED && (
              <div className="space-y-1.5">
                <Label htmlFor="hs-att-date" className="text-xs text-muted-foreground">Date</Label>
                <Input id="hs-att-date" type="date" className="h-9 w-40 bg-background" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            )}

            <div className="space-y-1.5 flex-1 min-w-[200px] sm:max-w-xs">
              <Label htmlFor="hs-search" className="text-xs text-muted-foreground">Search</Label>
              <Input
                id="hs-search"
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
                {hasStudentQuery ? "Apply Filters" : "Load"}
              </Button>
            </div>
          </div>

          {tab === "students" ? (
            !hasAllottedQuery ? (
              <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
                No Students Loaded. Set a filter above, then choose Load.
              </div>
            ) : (
            <div className="rounded-xl border bg-card overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b bg-muted/20 text-xs text-muted-foreground">
                <span>
                  Showing <strong className="text-foreground">{filteredAllotted.length}</strong> of{" "}
                  {aoFiltered.data?.totalMatchingStudents ?? allottedSource.length} matching student
                  {(aoFiltered.data?.totalMatchingStudents ?? allottedSource.length) === 1 ? "" : "s"}
                  {(aoFiltered.data?.totalMatchingStudents ?? 0) > 300 ? " (first 300 — narrow filters for more)" : ""}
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
                      {HOSTEL_ATTENDANCE_ENABLED && (
                        <>
                          <th className="p-2.5">Attendance ({date})</th>
                          <th className="p-2.5">Marked By</th>
                        </>
                      )}
                      <th className="p-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAllotted.map((s) => (
                      <tr key={s.studentId} className="border-b last:border-0 hover:bg-muted/20">
                        <td className="p-2.5 whitespace-nowrap">{s.regdNo || "—"}</td>
                        <td className="p-2.5 font-medium">{s.name}</td>
                        <td className="p-2.5 text-xs text-muted-foreground">
                          {[s.department || s.course, yearLabel(s.year)].filter((x) => x && x !== "—").join(" · ") || "—"}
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
                        {HOSTEL_ATTENDANCE_ENABLED && (
                          <>
                            <td className="p-2.5">
                              {s.record ? (
                                <Badge className={s.record.status === "IN" ? "bg-emerald-600 text-white hover:bg-emerald-600" : ""} variant={s.record.status === "OUT" ? "destructive" : "default"}>
                                  {s.record.status}
                                </Badge>
                              ) : (
                                <Badge variant="secondary">Unmarked</Badge>
                              )}
                            </td>
                            <td className="p-2.5 text-xs text-muted-foreground">
                              {s.record ? (
                                <>
                                  {s.record.source === "PASSKEY"
                                    ? "Student (Passkey)"
                                    : s.record.onBehalfOfCaretakerName
                                      ? `${s.record.markedByName} · ${s.record.onBehalfOfCaretakerName}`
                                      : `Warden (${s.record.markedByName})`}
                                  {" · "}
                                  {formatTime(s.record.markedAtMs)}
                                </>
                              ) : "—"}
                            </td>
                          </>
                        )}
                        <td className="p-2.5 text-right whitespace-nowrap">
                          <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setDetailsStudent(s)}>
                            <Eye className="h-3.5 w-3.5 mr-1" />
                            Details
                          </Button>
                        </td>
                      </tr>
                    ))}
                    {!filteredAllotted.length && (
                      <tr>
                        <td className="p-6 text-center text-muted-foreground" colSpan={HOSTEL_ATTENDANCE_ENABLED ? 10 : 8}>
                          {isLoading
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
          ) : !hasUnallottedQuery ? (
            <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
              No Hostellers Loaded. Set a filter above, then choose Load.
            </div>
          ) : (
            <div className="rounded-xl border bg-card overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b bg-muted/20 text-xs text-muted-foreground">
                <span>
                  Showing <strong className="text-foreground">{filteredUnallotted.length}</strong> of{" "}
                  {aoFiltered.data?.totalMatchingUnallotted ?? unallottedSource.length} matching unallotted hosteller
                  {(aoFiltered.data?.totalMatchingUnallotted ?? unallottedSource.length) === 1 ? "" : "s"}
                  {(aoFiltered.data?.totalMatchingUnallotted ?? 0) > 300 ? " (first 300 — narrow filters for more)" : ""}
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
                    {filteredUnallotted.map((s) => (
                      <tr key={s.studentId} className="border-b last:border-0 hover:bg-muted/20">
                        <td className="p-2.5 whitespace-nowrap">{s.regdNo || "—"}</td>
                        <td className="p-2.5 font-medium">{s.name}</td>
                        <td className="p-2.5"><Badge variant="outline">{s.gender || "—"}</Badge></td>
                        <td className="p-2.5 text-xs text-muted-foreground">
                          {[s.course, s.department].filter(Boolean).join(" · ") || "—"}
                        </td>
                        <td className="p-2.5 text-xs text-muted-foreground">
                          {[yearLabel(s.year), s.section ? `Sec ${s.section}` : null].filter((x) => x && x !== "—").join(" · ") || "—"}
                        </td>
                      </tr>
                    ))}
                    {!filteredUnallotted.length && (
                      <tr>
                        <td className="p-6 text-center text-muted-foreground" colSpan={5}>
                          {aoFiltered.isLoading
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
                    {[yearLabel(detailsStudent.year), detailsStudent.section ? `Sec ${detailsStudent.section}` : null].filter((x) => x && x !== "—").join(" · ") || "—"}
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
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export default function HostelStudentsPage() {
  return (
    <Suspense>
      <HostelStudentsContent />
    </Suspense>
  );
}
