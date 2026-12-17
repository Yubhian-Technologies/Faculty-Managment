"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Building2, Search } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/theatre/client";
import { withListBack } from "@/lib/listReturn";
import type { CollegeHostelOverview } from "@/lib/hostel/server";
import { CollegeIncidentReportsView } from "@/components/hostel/CollegeIncidentReportsView";

const LIST_PATH = "/principal/hostel-students";

export default function PrincipalHostelStudentsPage() {
  const [tab, setTab] = useState<"allotted" | "unallotted" | "incidents">("allotted");
  const [q, setQ] = useState("");
  const [blockFilter, setBlockFilter] = useState("");
  const [deptFilter, setDeptFilter] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["college", "hostel-students"],
    queryFn: () => api<CollegeHostelOverview>("/api/college/hostel-students"),
  });

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const s of data?.students ?? []) if (s.department) set.add(s.department);
    for (const s of data?.unallotted ?? []) if (s.department) set.add(s.department);
    return [...set].sort();
  }, [data]);

  const query = q.trim().toLowerCase();
  const allottedRows = useMemo(
    () =>
      (data?.students ?? []).filter((s) => {
        if (blockFilter && s.blockId !== blockFilter) return false;
        if (deptFilter && s.department !== deptFilter) return false;
        if (query && !`${s.name} ${s.regdNo} ${s.room} ${s.block}`.toLowerCase().includes(query)) return false;
        return true;
      }),
    [data, blockFilter, deptFilter, query],
  );

  const unallottedRows = useMemo(
    () =>
      (data?.unallotted ?? []).filter((s) => {
        if (deptFilter && s.department !== deptFilter) return false;
        if (query && !`${s.name} ${s.regdNo}`.toLowerCase().includes(query)) return false;
        return true;
      }),
    [data, deptFilter, query],
  );

  const acCount = useMemo(() => (data?.students ?? []).filter((s) => s.ac).length, [data]);
  const nonAcCount = (data?.students.length ?? 0) - acCount;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Hostel Students"
        description="Students of your college living in the hostel, with block and room details."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/principal/students">All Students</Link>
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">In Hostel (Allotted)</p><p className="text-2xl font-semibold">{data?.totals.students ?? 0}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Awaiting Room Allotment</p><p className="text-2xl font-semibold">{data?.totals.unallotted ?? 0}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">AC Beds</p><p className="text-2xl font-semibold">{acCount}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Non-AC Beds</p><p className="text-2xl font-semibold">{nonAcCount}</p></CardContent></Card>
      </div>

      {(data?.blocks ?? []).some((b) => b.mine > 0) && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {data!.blocks.filter((b) => b.mine > 0).map((b) => (
            <Card key={b.id}>
              <CardContent className="p-4 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-sm flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5 text-muted-foreground" />{b.name}</p>
                  <Badge variant="outline">{b.gender === "BOYS" ? "Boys" : "Girls"}</Badge>
                </div>
                <p className="text-sm"><span className="font-semibold">{b.mine}</span> student{b.mine === 1 ? "" : "s"} from your college</p>
                <p className="text-xs text-muted-foreground">{b.occupied} of {b.beds} total beds filled</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Button size="sm" variant={tab === "allotted" ? "default" : "outline"} onClick={() => setTab("allotted")}>
            Allotted ({allottedRows.length})
          </Button>
          <Button size="sm" variant={tab === "unallotted" ? "default" : "outline"} onClick={() => setTab("unallotted")}>
            Awaiting Allotment ({unallottedRows.length})
          </Button>
          <Button size="sm" variant={tab === "incidents" ? "default" : "outline"} onClick={() => setTab("incidents")}>
            Incident Reports
          </Button>
        </div>

        {tab !== "incidents" && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input className="pl-9 w-64" placeholder="Search name, Regd. No, room" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            {tab === "allotted" && (
              <select
                aria-label="Filter by block"
                className="h-9 rounded-md border bg-background px-2 text-sm"
                value={blockFilter}
                onChange={(e) => setBlockFilter(e.target.value)}
              >
                <option value="">All Blocks</option>
                {(data?.blocks ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            )}
            <select
              aria-label="Filter by department"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
            >
              <option value="">All Departments</option>
              {departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        )}
      </div>

      {error && <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Unable to load hostel students."}</p>}

      {tab === "incidents" ? (
        <CollegeIncidentReportsView
          blocks={data?.blocks}
          studentHref={(r, sid) => withListBack(`/principal/students/${sid ?? r.studentId}`, LIST_PATH, LIST_PATH)}
        />
      ) : tab === "allotted" ? (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left bg-muted/40">
                <th className="p-2.5">Regd. No</th>
                <th className="p-2.5">Name</th>
                <th className="p-2.5">Department</th>
                <th className="p-2.5">Year</th>
                <th className="p-2.5">Block</th>
                <th className="p-2.5">Room</th>
                <th className="p-2.5">Bed</th>
                <th className="p-2.5">Type</th>
              </tr>
            </thead>
            <tbody>
              {allottedRows.map((s) => (
                <tr key={s.studentId} className="border-b last:border-0 hover:bg-muted/30">
                  <td className="p-2.5">{s.regdNo || "—"}</td>
                  <td className="p-2.5">
                    <Link href={withListBack(`/principal/students/${s.studentId}`, LIST_PATH, LIST_PATH)} className="font-medium text-primary hover:underline">
                      {s.name}
                    </Link>
                  </td>
                  <td className="p-2.5">{s.department || "—"}</td>
                  <td className="p-2.5">{s.year ? `Year ${s.year}` : "—"}</td>
                  <td className="p-2.5">{s.block}</td>
                  <td className="p-2.5">{s.room}</td>
                  <td className="p-2.5">{s.bedNo}</td>
                  <td className="p-2.5"><Badge variant="outline">{s.ac ? "AC" : "Non-AC"}</Badge></td>
                </tr>
              ))}
              {!allottedRows.length && (
                <tr><td className="p-4 text-muted-foreground" colSpan={8}>{isLoading ? "Loading..." : "No allotted hostel students found."}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left bg-muted/40">
                <th className="p-2.5">Regd. No</th>
                <th className="p-2.5">Name</th>
                <th className="p-2.5">Gender</th>
                <th className="p-2.5">Department</th>
                <th className="p-2.5">Course</th>
                <th className="p-2.5">Year</th>
              </tr>
            </thead>
            <tbody>
              {unallottedRows.map((s) => (
                <tr key={s.studentId} className="border-b last:border-0 hover:bg-muted/30">
                  <td className="p-2.5">{s.regdNo || "—"}</td>
                  <td className="p-2.5">
                    <Link href={withListBack(`/principal/students/${s.studentId}`, LIST_PATH, LIST_PATH)} className="font-medium text-primary hover:underline">
                      {s.name}
                    </Link>
                  </td>
                  <td className="p-2.5">{s.gender || "—"}</td>
                  <td className="p-2.5">{s.department || "—"}</td>
                  <td className="p-2.5">{s.course || "—"}</td>
                  <td className="p-2.5">{s.year ? `Year ${s.year}` : "—"}</td>
                </tr>
              ))}
              {!unallottedRows.length && (
                <tr><td className="p-4 text-muted-foreground" colSpan={6}>{isLoading ? "Loading..." : "All hostellers of your college have a bed."}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
