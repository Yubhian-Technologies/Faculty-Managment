"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BookOpen, Building2, FileText, GraduationCap, Layers, Search, Users } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SUBJECT_CATEGORY_LABELS, subjectTypeDisplayLabel, type SubjectType } from "@/types";
import type { SubjectDetailResponse } from "@/app/api/college/academics/subjects/[subjectId]/route";

const ALL = "__all__";

export function SubjectDetailView({ subjectId }: { subjectId: string }) {
  const [deptFilter, setDeptFilter] = useState(ALL);
  const [statusFilter, setStatusFilter] = useState<string>(ALL);
  const [search, setSearch] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["academics-subject-detail", subjectId],
    queryFn: async () => {
      const res = await fetch(`/api/college/academics/subjects/${encodeURIComponent(subjectId)}`);
      const json = (await res.json()) as SubjectDetailResponse & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to load subject details");
      return json;
    },
  });

  const deptOptions = useMemo(() => {
    const names = new Set((data?.sectionFacultyRows ?? []).map((r) => r.departmentName));
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [data]);

  const filteredSectionRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.sectionFacultyRows ?? []).filter((r) => {
      if (deptFilter !== ALL && r.departmentName !== deptFilter) return false;
      if (statusFilter !== ALL && r.status !== statusFilter) return false;
      if (q) {
        const hit = [r.departmentName, r.sectionName, r.facultyName, r.semesterLabel, r.batch, r.electiveBatch ?? ""]
          .some((v) => v.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [data, deptFilter, statusFilter, search]);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-10 w-48 animate-pulse rounded-md bg-muted/40" />
        <div className="h-44 animate-pulse rounded-xl border bg-muted/30" />
        <div className="h-64 animate-pulse rounded-xl border bg-muted/30" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-4">
        <Button asChild variant="outline" size="sm">
          <Link href="/academics/subjects-matrix">
            <ArrowLeft className="mr-1.5 h-4 w-4" />
            Back to Subjects Matrix
          </Link>
        </Button>
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive" role="alert">
          {error instanceof Error ? error.message : "Subject not found"}
        </p>
      </div>
    );
  }

  const { subject, curriculumAssignments, summary } = data;
  const categoryLabel =
    subject.category === "OTHER"
      ? subject.customCategory || "Other"
      : subject.category
        ? (SUBJECT_CATEGORY_LABELS[subject.category] ?? subject.category)
        : "—";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/academics/subjects-matrix">
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              Subjects Matrix
            </Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/academics/course-structure?step=subjects">Curriculum Subjects</Link>
          </Button>
        </div>

        {subject.syllabusUrl && (
          <Button asChild variant="outline" size="sm">
            <a href={subject.syllabusUrl} target="_blank" rel="noreferrer">
              <FileText className="mr-1.5 h-4 w-4" />
              {subject.syllabusFileName ? `Syllabus: ${subject.syllabusFileName}` : "View Syllabus PDF"}
            </a>
          </Button>
        )}
      </div>

      <PageHeader
        title={`${subject.code ? `${subject.code} — ` : ""}${subject.name}`}
        description={[
          subject.courseName,
          subject.regulation ? `Regulation ${subject.regulation}` : null,
          subjectTypeDisplayLabel(subject.type as SubjectType),
        ]
          .filter(Boolean)
          .join(" · ")}
      />

      {/* Master Subject Metadata */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <BookOpen className="h-4 w-4 text-primary" />
            Subject Overview
          </CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">Subject Code</dt>
              <dd className="mt-0.5 font-mono font-medium">{subject.code || "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Short Code</dt>
              <dd className="mt-0.5 font-medium">
                {subject.shortCode || "—"}
                {subject.altShortCode ? ` / ${subject.altShortCode}` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Category</dt>
              <dd className="mt-0.5 font-medium">{categoryLabel}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Type</dt>
              <dd className="mt-0.5 font-medium">{subjectTypeDisplayLabel(subject.type as SubjectType)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">L - T - P</dt>
              <dd className="mt-0.5 font-medium tabular-nums">
                {subject.lectureHours} - {subject.tutorialHours} - {subject.practicalHours}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Hours / Week</dt>
              <dd className="mt-0.5 font-medium tabular-nums">{subject.hoursPerWeek}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Credits</dt>
              <dd className="mt-0.5 font-medium tabular-nums">{subject.credits}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Marks (Int + Ext = Total)</dt>
              <dd className="mt-0.5 font-medium tabular-nums">
                {subject.internalMarks != null || subject.externalMarks != null || subject.totalMarks != null
                  ? `${subject.internalMarks ?? 0} + ${subject.externalMarks ?? 0} = ${subject.totalMarks ?? (subject.internalMarks ?? 0) + (subject.externalMarks ?? 0)}`
                  : "—"}
              </dd>
            </div>
            {subject.ownerDepartmentNames.length > 0 && (
              <div className="sm:col-span-2 lg:col-span-4">
                <dt className="text-xs text-muted-foreground">Owner Department(s)</dt>
                <dd className="mt-1 flex flex-wrap gap-1.5">
                  {subject.ownerDepartmentNames.map((d) => (
                    <Badge key={d} variant="secondary">
                      {d}
                    </Badge>
                  ))}
                </dd>
              </div>
            )}
          </dl>
        </CardContent>
      </Card>

      {/* KPI Summary */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="flex items-center gap-3 p-4">
            <Building2 className="h-5 w-5 text-primary" />
            <div>
              <p className="text-xs text-muted-foreground">Departments</p>
              <p className="text-xl font-semibold tabular-nums">{summary.departmentCount}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-3 p-4">
            <Layers className="h-5 w-5 text-primary" />
            <div>
              <p className="text-xs text-muted-foreground">Year / Semesters</p>
              <p className="text-xl font-semibold tabular-nums">{summary.semesterCount}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-3 p-4">
            <GraduationCap className="h-5 w-5 text-primary" />
            <div>
              <p className="text-xs text-muted-foreground">Sections</p>
              <p className="text-xl font-semibold tabular-nums">
                {summary.sectionCount}
                {summary.unassignedSectionCount > 0 && (
                  <span className="ml-1.5 text-xs font-normal text-amber-600 dark:text-amber-400">
                    ({summary.unassignedSectionCount} unassigned)
                  </span>
                )}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-3 p-4">
            <Users className="h-5 w-5 text-primary" />
            <div>
              <p className="text-xs text-muted-foreground">Faculty Dealing</p>
              <p className="text-xl font-semibold tabular-nums">{summary.facultyCount}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Curriculum Assignments: Departments, Years & Semesters */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Departments &amp; Semesters Offering This Subject</CardTitle>
        </CardHeader>
        <CardContent>
          {curriculumAssignments.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              This subject is not yet assigned to any department or semester.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                    <th className="px-3 py-2 font-medium">Department</th>
                    <th className="px-3 py-2 font-medium">Year</th>
                    <th className="px-3 py-2 font-medium">Semester</th>
                    <th className="px-3 py-2 font-medium">Regulation</th>
                    <th className="px-3 py-2 text-right font-medium">L-T-P</th>
                    <th className="px-3 py-2 text-right font-medium">Hrs/Wk</th>
                    <th className="px-3 py-2 text-right font-medium">Credits</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {curriculumAssignments.map((ca) => (
                    <tr key={ca.id} className="hover:bg-muted/20">
                      <td className="px-3 py-2 font-medium">
                        {ca.departmentName}
                        {ca.secondaryDepartmentNames.length > 0 && (
                          <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                            (Branches: {ca.secondaryDepartmentNames.join(", ")})
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 tabular-nums">Year {ca.year || "—"}</td>
                      <td className="px-3 py-2 tabular-nums">Sem {ca.semester || "—"}</td>
                      <td className="px-3 py-2">{ca.regulation || "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {ca.lectureHours}-{ca.tutorialHours}-{ca.practicalHours}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{ca.hoursPerWeek}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{ca.credits}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Sections & Faculty Dealing */}
      <Card>
        <CardHeader className="space-y-3 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Sections &amp; Faculty Dealing</CardTitle>
            <span className="text-xs text-muted-foreground">
              Showing {filteredSectionRows.length} of {data.sectionFacultyRows.length} entries
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Select value={deptFilter} onValueChange={setDeptFilter}>
              <SelectTrigger className="h-9">
                <SelectValue placeholder="All Departments" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All Departments</SelectItem>
                {deptOptions.map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-9">
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All Statuses</SelectItem>
                <SelectItem value="ASSIGNED">Assigned Faculty</SelectItem>
                <SelectItem value="UNASSIGNED">Not Assigned</SelectItem>
              </SelectContent>
            </Select>

            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search section or faculty…"
                className="h-9 pl-8"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {filteredSectionRows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No section or faculty assignments match the current filters.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                    <th className="px-3 py-2 font-medium">Department</th>
                    <th className="px-3 py-2 font-medium">Year</th>
                    <th className="px-3 py-2 font-medium">Semester</th>
                    <th className="px-3 py-2 font-medium">Section</th>
                    <th className="px-3 py-2 font-medium">Faculty Dealing</th>
                    <th className="px-3 py-2 font-medium">Details</th>
                    <th className="px-3 py-2 text-right font-medium">Hrs/Wk</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredSectionRows.map((row) => (
                    <tr key={row.id} className="hover:bg-muted/20">
                      <td className="px-3 py-2 font-medium">{row.departmentName}</td>
                      <td className="px-3 py-2 tabular-nums">Year {row.year || "—"}</td>
                      <td className="px-3 py-2">{row.semesterLabel}</td>
                      <td className="px-3 py-2 font-medium">
                        {row.sectionName}
                        {row.batch ? (
                          <span className="ml-1.5 text-xs font-normal text-muted-foreground">({row.batch})</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2">
                        {row.status === "ASSIGNED" ? (
                          <span className="font-medium">{row.facultyName}</span>
                        ) : (
                          <span className="text-muted-foreground italic">Not Assigned</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {[
                          row.part ? `Part: ${row.part}` : null,
                          row.electiveBatch ? `Batch: ${row.electiveBatch}` : null,
                          row.studentCount != null ? `${row.studentCount} students` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.hoursPerWeek}</td>
                      <td className="px-3 py-2">
                        {row.status === "ASSIGNED" ? (
                          <Badge variant="secondary">Assigned</Badge>
                        ) : (
                          <Badge variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-400">
                            Unassigned
                          </Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
