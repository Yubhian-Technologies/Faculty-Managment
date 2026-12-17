"use client";

import { studentStatusLabel } from "@/lib/students/statusLabel";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download, Search, Users } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { SectionTimetable } from "@/components/academics/SectionTimetable";
import { CardSkeleton } from "@/components/shared/SkeletonLoader";
import { Pagination } from "@/components/shared/Pagination";
import { usePagination } from "@/hooks/usePagination";
import { toast } from "@/hooks/useToast";
import { toCSV, downloadCSV } from "@/lib/utils/csv";
import type { Section, StudentRecord } from "@/types";

function ordinalYear(year: number) {
  const suffix = year === 1 ? "st" : year === 2 ? "nd" : year === 3 ? "rd" : "th";
  return `${year}${suffix} Year`;
}

// One section's roster (rendered in place inside the Courses page toggles), for Principal / Vice Principal / College Admin.
// View-only throughout: the student write routes are HOD / College Office, so
// this offers no edit, no add and no remove - clicking a row opens the same
// full profile the HOD sees, and nothing more.
export function SectionRoster({ sectionId: id, onBack, backLabel = "Back to Sections" }: {
  sectionId: string;
  onBack: () => void;
  backLabel?: string;
}) {
  const router = useRouter();
  const [section, setSection] = useState<Section | null>(null);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [tab, setTab] = useState<"students" | "timetable">("students");
  const [query, setQuery] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        // One request: the section and ONLY its own students (department or, for a shared first year,
        // secondaryDepartment + name + year + course - the canonical section roster), never the whole
        // college's Sections list or every same-named section of that year.
        const res = await fetch(`/api/college/students?sectionId=${encodeURIComponent(id)}`);
        const data = (await res.json()) as { section?: Section; students?: StudentRecord[]; error?: string };
        const sec = res.ok ? data.section ?? null : null;
        setSection(sec);
        if (!sec) {
          toast({ variant: "destructive", title: "Section not found" });
          return;
        }
        setStudents(data.students ?? []);
      } catch {
        toast({ variant: "destructive", title: "Unable to load section" });
      } finally {
        setIsLoading(false);
      }
    })();
  }, [id]);

  // Search and paging work on the section's already-loaded students (20 rows a page, like the HOD's
  // section page); Export CSV still takes the whole section.
  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () => (q
      ? students.filter((s) => [s.rollNumber, s.name, s.email].some((v) => (v ?? "").toLowerCase().includes(q)))
      : students),
    [students, q]
  );
  const pager = usePagination(filtered, 20);
  const { setPage } = pager;
  useEffect(() => { setPage(1); }, [q, setPage]);

  const backButton = (
    <Button variant="outline" onClick={onBack}>
      <ArrowLeft className="h-4 w-4 mr-1" />{backLabel}
    </Button>
  );

  if (isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Section" description="Loading…" actions={backButton} />
        <CardSkeleton />
      </div>
    );
  }

  if (!section) {
    return (
      <div className="space-y-6">
        <PageHeader title="Section not found" description="It may have been deleted." actions={backButton} />
      </div>
    );
  }


  function handleExportCsv() {
    if (!section) return;
    const headers = ["Regd Number", "Name of the Student", "Status", "Gender", "Email"];
    const rows = students.map((s) => [
      s.rollNumber ?? "",
      s.name ?? "",
      studentStatusLabel(s),
      s.gender ?? "",
      s.email ?? "",
    ]);
    downloadCSV(toCSV([headers, ...rows]), `${section?.name ?? "section"}_students.csv`);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={section.name}
        description={`${section.department}${section.courseName ? ` · ${section.courseName}` : ""} · ${ordinalYear(section.year)}`}
        actions={backButton}
      />

      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        {section.batch && <Badge variant="outline" className="text-xs">{section.batch}</Badge>}
        {section.regulation && <Badge variant="outline" className="text-xs">{section.regulation}</Badge>}
        <span className="flex items-center gap-1.5">
          <Users className="h-4 w-4" />
          <strong className="text-foreground">{students.length}</strong> student{students.length !== 1 ? "s" : ""} enrolled
        </span>
        <span>
          Incharge:{" "}
          {section.facultyInchargeName
            ? <strong className="text-foreground">{section.facultyInchargeName}</strong>
            : <span className="italic">Not assigned</span>}
        </span>
      </div>

      <div role="tablist" className="inline-flex gap-1 rounded-lg bg-muted p-1">
        {([["students", "Students"], ["timetable", "Timetable"]] as const).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
              tab === key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "timetable" && <SectionTimetable section={section} />}

      {tab === "students" && (
      <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by regd. number, name or email"
            className="pl-9"
          />
        </div>
        <Button variant="outline" size="sm" onClick={handleExportCsv} disabled={students.length === 0}>
          <Download className="h-4 w-4 mr-1.5" />Export CSV
        </Button>
      </div>

      <Card>
        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              {students.length === 0 ? "No students in this section yet." : "No students match your search."}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Regd Number</th>
                    <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Name of the Student</th>
                    <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Status</th>
                    <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Gender</th>
                    <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Email</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {pager.pageItems.map((s) => (
                    <tr
                      key={s.id}
                      onClick={() => router.push(`/principal/students/${s.id}`)}
                      className="cursor-pointer hover:bg-muted/40 transition-colors"
                    >
                      <td className="px-4 py-2.5 font-mono">{s.rollNumber}</td>
                      <td className="px-4 py-2.5 font-medium">{s.name}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant={s.status === "REGULAR" ? "default" : "secondary"} className="text-xs">
                          {studentStatusLabel(s)}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">{s.gender || "-"}</td>
                      <td className="px-4 py-2.5 text-muted-foreground">{s.email || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
      {filtered.length > 0 && (
        <Pagination
          page={pager.page}
          pageSize={pager.pageSize}
          total={pager.total}
          onPageChange={pager.setPage}
          onPageSizeChange={pager.setPageSize}
        />
      )}
      </>
      )}
    </div>
  );
}
