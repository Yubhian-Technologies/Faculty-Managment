"use client";

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Download, FileText } from "lucide-react";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { downloadTableDocx, downloadTableXlsx, type TableExport } from "@/lib/attendance/tableExport";
import { SubjectBlockRow } from "@/components/shared/SubjectBlockRow";
import { downloadStudentAttendanceReport } from "@/lib/pdf/studentAttendanceReportTemplate";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { toast } from "@/hooks/useToast";
import { yearSemesterLabel, yearAndSemesterOptionLabel } from "@/lib/academic/format";
import { SubjectAttendanceFilters } from "@/components/attendance/SubjectAttendanceFilters";
import { filterSubjectRows, hasSubjectFilters, NO_SUBJECT_FILTERS, totalOfRows, type SubjectFilters } from "@/lib/studentAttendance/subjectFilters";
import { DEFAULT_SHORTAGE_THRESHOLD } from "@/lib/studentAttendance/shortage";
import { groupByCategory, SUBJECT_ATTENDANCE_CATEGORIES, type SubjectAttendanceCategory } from "@/lib/studentAttendance/subjectCategory";

const MONTH_LABELS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus:border-primary focus:outline-none";

interface StudentInfo {
  rollNumber: string;
  name: string;
  department: string;
  course: string | null;
  year: number;
  section: string;
  photoUrl?: string | null;
}
interface SubjectRow {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  category?: SubjectAttendanceCategory;
  held: number;
  attend: number;
  percent: number;
}
interface TotalRow {
  held: number;
  attend: number;
  percent: number;
}

function PercentCell({ value }: { value: number }) {
  return <span className={value < 75 ? "font-semibold text-red-600" : "text-foreground"}>{value.toFixed(2)}</span>;
}

/** yyyy-mm-dd -> dd/mm/yyyy */
function ddmmyyyy(dateStr: string) {
  const [y, m, d] = dateStr.split("-");
  return `${d}/${m}/${y}`;
}

// Per-student cumulative attendance history, mirroring the "Held / Attend /
// %" per-subject report an HOD would recognize from the previous system -
// Monthly (one month), Period (a custom date range), or Till now (this
// student's entire history) all share the same table shape, just a
// different range passed to /api/college/student-attendance-history. Shared
// by both hod/students/[studentId]/attendance and the Principal's own
// Department -> Course -> Section -> Student drill-down (see
// principal/attendance-history/...) - the API itself already allows both
// roles (HOD scoped to their own department, Principal/VP unrestricted), so
// this is purely a display-layer reuse: the caller supplies which student
// and where "Back" goes, everything else is identical between the two.
export function StudentAttendanceHistoryReport({
  studentId,
  studentName,
  backHref,
  onBack,
}: {
  studentId: string;
  studentName: string;
  /** Where Back navigates. Omit when the report is shown inline and `onBack` closes it instead. */
  backHref?: string;
  onBack?: () => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Arriving from a section-wide report's Registration No. link (see
  // hod/monthly-records/.../[year]/[month]/page.tsx and .../range/page.tsx)
  // carries the exact range already on screen there, so this page can show
  // the matching breakdown immediately instead of landing on the picker and
  // making the caller re-pick the same month/range and hit Show again.
  // Absent entirely when reached from a plain student list (no range picked
  // yet).
  const modeParam = searchParams.get("mode");
  const yearParam = searchParams.get("year");
  const monthParam = searchParams.get("month");
  const fromParam = searchParams.get("from");
  const toParam = searchParams.get("to");
  const semesterParam = searchParams.get("semester");

  const now = new Date();
  const [mode, setMode] = useState<"monthly" | "period" | "tillnow" | "semester">(
    modeParam === "period" || modeParam === "tillnow" || modeParam === "semester" ? modeParam : "monthly"
  );
  const [month, setMonth] = useState(monthParam ? Number(monthParam) : now.getMonth() + 1);
  const [year, setYear] = useState(yearParam ? Number(yearParam) : now.getFullYear());
  const [from, setFrom] = useState(fromParam ?? "");
  const [to, setTo] = useState(toParam ?? "");
  // This student's configured semester numbers (course-year's
  // CourseYearTiming) - empty when none are set up, which keeps the
  // Semester tab hidden below, same convention as the Teaching Assignments
  // page's own semester picker.
  const [availableSemesters, setAvailableSemesters] = useState<number[]>([]);
  const [semester, setSemester] = useState<number | null>(semesterParam ? Number(semesterParam) : null);

  // Arriving with an explicit mode (from a report's Registration No. link)
  // already answers "which range" - showing the Monthly/Period/Till now
  // picker again would just be noise before the sheet actually asked for.
  // Starts collapsed in that case; a "Change range" link brings it back if
  // a different range is wanted without navigating away.
  const [isPickerOpen, setIsPickerOpen] = useState(!modeParam);

  const [hasShown, setHasShown] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [student, setStudent] = useState<StudentInfo | null>(null);
  const [allSubjects, setSubjects] = useState<SubjectRow[]>([]);
  const [fullTotal, setTotal] = useState<TotalRow | null>(null);
  const [filters, setFilters] = useState<SubjectFilters>(NO_SUBJECT_FILTERS);
  // Theory / Labs / Non Teaching (the circles in the filter strip; none chosen = every subject): the table, its total and
  // every download show only that group.
  const [category, setCategory] = useState<SubjectAttendanceCategory | "ALL">("ALL");
  const categoryLabel = category === "ALL" ? "" : SUBJECT_ATTENDANCE_CATEGORIES.find((c) => c.key === category)!.label;
  const inCategory = useMemo(() => (category === "ALL" ? allSubjects : allSubjects.filter((s) => (s.category ?? "THEORY") === category)), [allSubjects, category]);
  // The loaded table narrowed by the category and the filters; the total follows the rows shown.
  const { subjects, total } = useMemo(() => {
    const rows = hasSubjectFilters(filters)
      ? (filterSubjectRows(inCategory.map((s) => ({ ...s, attended: s.attend })), filters, DEFAULT_SHORTAGE_THRESHOLD) as SubjectRow[])
      : inCategory;
    if (rows.length === 0) return { subjects: rows, total: allSubjects.length === 0 ? fullTotal : null };
    const t = totalOfRows(rows.map((s) => ({ ...s, attended: s.attend })));
    return { subjects: rows, total: { held: t.held, attend: t.attended, percent: t.percent ?? 0 } };
  }, [inCategory, allSubjects.length, fullTotal, filters]);
  // The exact range actually fetched, captured at Show time - so the report
  // card's title line reflects what's on screen even if the pickers above
  // are changed again before hitting Show a second time.
  const [shownRangeLabel, setShownRangeLabel] = useState("");
  // The PDF's "Attendance as on <date>": the range's last day, never later than today ("YYYY-MM-DD").
  const [asOn, setAsOn] = useState("");

  const yearOptions = [now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2, now.getFullYear() - 3];

  // Excel / PDF of the table on screen (filters applied), with the college letterhead and the student's details.
  const { collegeInfo } = useCollegeInfo();
  function exportData(): TableExport {
    const who = student
      ? [`Regd. No ${student.rollNumber || "-"}`, student.name, student.course, student.department, `Year ${student.year}`, student.section ? `Section ${student.section}` : ""].filter(Boolean).join(" · ")
      : studentName;
    return {
      title: `Student Attendance Report - ${shownRangeLabel}${categoryLabel ? ` - ${categoryLabel} Subjects` : ""}`,
      photoUrl: student?.photoUrl ?? null,
      subtitle: who,
      headers: ["Sl.No.", "Subject", "Held", "Attended", "%"],
      rows: [
        // Each group under its heading (Theory / Practical / Co-Curricular), numbered from 1 inside the group.
        ...groupByCategory(subjects).flatMap((g) => [
          ["", g.heading, "", "", ""],
          ...g.rows.map((x, i) => [i + 1, x.subjectName, x.held, x.attend, `${x.percent.toFixed(2)}`]),
        ]),
        ...(total ? [["", "Total", total.held, total.attend, `${total.percent.toFixed(2)}`]] : []),
      ],
      ...(collegeInfo?.name ? { college: { name: collegeInfo.name, logoUrl: collegeInfo.logoUrl } } : {}),
    };
  }
  const fileName = `Attendance_${(student?.rollNumber || studentName).replace(/[^A-Za-z0-9]+/g, "_")}`;
  // The PDF is a formal report (letterhead, particulars, summary, subject-wise with remarks, signatures).
  // "With Mid marks": the student's Mid marks (their current class's sheets) printed below the attendance.
  async function downloadPdf(withMids = false) {
    let mids: { code: string; name: string; mids: { midNumber: number; total: number | null; outOf: number; absent: boolean; final: boolean }[] }[] | undefined;
    if (withMids) {
      const res = await fetch(`/api/college/student-mid-marks?studentId=${encodeURIComponent(studentId)}`);
      const d = await res.json() as { subjects?: typeof mids; error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to load the Mid marks");
      mids = d.subjects ?? [];
    }
    return downloadStudentAttendanceReport({
      college: { name: collegeInfo?.name ?? "", logoUrl: collegeInfo?.logoUrl, affiliation: collegeInfo?.affiliation, address: collegeInfo?.address },
      student: student
        ? { rollNumber: student.rollNumber, name: student.name, course: student.course, department: student.department, year: student.year, section: student.section, photoUrl: student.photoUrl }
        : { rollNumber: "", name: studentName, department: "", year: "" },
      asOn,
      subjects: subjects.map((x) => ({ name: x.subjectName, held: x.held, attended: x.attend, percent: x.percent, group: groupByCategory([x])[0].heading })),
      total: total ? { held: total.held, attended: total.attend, percent: total.percent } : null,
      threshold: DEFAULT_SHORTAGE_THRESHOLD,
      ...(categoryLabel ? { categoryLabel } : {}),
      filtered: hasSubjectFilters(filters),
      ...(withMids ? { mids } : {}),
    }, `${fileName}${withMids ? "_with_Mid_Marks" : ""}.pdf`);
  }

  async function handleShow() {
    if (mode === "period") {
      if (!from || !to) {
        toast({ variant: "destructive", title: "Pick both a From and To date" });
        return;
      }
      // "YYYY-MM-DD" strings sort chronologically, so a plain string
      // comparison is enough - no Date parsing needed.
      if (from > to) {
        toast({ variant: "destructive", title: "From date must be before the To date" });
        return;
      }
    }
    if (mode === "semester" && semester == null) {
      toast({ variant: "destructive", title: "Pick a semester" });
      return;
    }
    setIsLoading(true);
    setHasShown(true);
    setFilters(NO_SUBJECT_FILTERS);
    try {
      const params = new URLSearchParams({ studentId });
      const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
      const monthEnd = `${year}-${String(month).padStart(2, "0")}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;
      const rangeEnd = mode === "monthly" ? monthEnd : mode === "period" ? to : todayKey;
      setAsOn(rangeEnd < todayKey ? rangeEnd : todayKey);
      if (mode === "monthly") {
        params.set("year", String(year));
        params.set("month", String(month));
        setShownRangeLabel(`${MONTH_LABELS[month - 1]} ${year}`);
      } else if (mode === "period") {
        params.set("from", from);
        params.set("to", to);
        setShownRangeLabel(`${ddmmyyyy(from)} to ${ddmmyyyy(to)}`);
      } else if (mode === "semester") {
        params.set("semester", String(semester));
        setShownRangeLabel(`Sem ${yearSemesterLabel(Number(semester))}`);
      } else {
        setShownRangeLabel("entire history");
      }
      const res = await fetch(`/api/college/student-attendance-history?${params.toString()}`);
      if (!res.ok) throw new Error("Unable to load attendance history");
      const json = (await res.json()) as { student?: StudentInfo; subjects?: SubjectRow[]; total?: TotalRow; availableSemesters?: number[] };
      setStudent(json.student ?? null);
      setSubjects(json.subjects ?? []);
      setTotal(json.total ?? null);
      if (json.availableSemesters) setAvailableSemesters(json.availableSemesters);
    } catch {
      toast({ variant: "destructive", title: "Unable to load attendance history" });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    fetch(`/api/college/student-attendance-history?studentId=${studentId}&optionsOnly=true`)
      .then((r) => r.json() as Promise<{ availableSemesters?: number[] }>)
      .then((json) => setAvailableSemesters(json.availableSemesters ?? []))
      .catch(() => { /* Semester tab just stays hidden */ });

  }, [studentId]);

  useEffect(() => {
    if (!modeParam) return;
    // Runs once on mount only - modeParam (and the year/month/from/to it
    // came with) already seeded the state above; re-running this on every
    // state change would fight the caller's own later picker edits.
    void (async () => {
      await handleShow();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${studentName} — Attendance History`}
        description="Cumulative subject-wise attendance by month, for a date range or for the student's entire record."
        actions={
          <Button variant="outline" onClick={() => (onBack ? onBack() : backHref ? router.push(backHref) : router.back())}>
            <ArrowLeft className="h-4 w-4 mr-2" />Back
          </Button>
        }
      />

      {isPickerOpen ? (
        <Card>
          <CardContent className="p-4 space-y-4">
            <SegmentedTabs
              value={mode}
              onChange={(v) => setMode(v as "monthly" | "period" | "tillnow" | "semester")}
              options={[
                { key: "monthly", label: "Monthly" },
                { key: "period", label: "Period" },
                ...(availableSemesters.length > 0 ? [{ key: "semester", label: "Semester" }] : []),
                { key: "tillnow", label: "Till now" },
              ]}
            />

            {mode === "monthly" && (
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-40 space-y-1.5">
                  <label className="text-sm font-medium">Month</label>
                  <select className={selectClass} value={month} onChange={(e) => setMonth(Number(e.target.value))}>
                    {MONTH_LABELS.map((label, i) => <option key={label} value={i + 1}>{label}</option>)}
                  </select>
                </div>
                <div className="w-32 space-y-1.5">
                  <label className="text-sm font-medium">Year</label>
                  <select className={selectClass} value={year} onChange={(e) => setYear(Number(e.target.value))}>
                    {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
                  </select>
                </div>
              </div>
            )}

            {mode === "period" && (
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-44 space-y-1.5">
                  <label className="text-sm font-medium">From</label>
                  <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div className="w-44 space-y-1.5">
                  <label className="text-sm font-medium">To</label>
                  <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
                </div>
              </div>
            )}

            {mode === "semester" && (
              <div className="w-40 space-y-1.5">
                <label className="text-sm font-medium">Semester</label>
                <select
                  className={selectClass}
                  value={semester ?? ""}
                  onChange={(e) => setSemester(e.target.value ? Number(e.target.value) : null)}
                >
                  <option value="">Select</option>
                  {availableSemesters.map((s) => <option key={s} value={s}>{yearAndSemesterOptionLabel(s)}</option>)}
                </select>
              </div>
            )}

            <div className="flex flex-wrap items-end gap-3">
              <Button onClick={() => void handleShow()} loading={isLoading}>Load</Button>
              {hasShown && (
                <Button variant="outline" onClick={() => { setCategory("ALL"); setFilters(NO_SUBJECT_FILTERS); }}>Reset</Button>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <button
          type="button"
          onClick={() => setIsPickerOpen(true)}
          className="text-sm font-medium text-primary hover:underline"
        >
          Change range
        </button>
      )}

      {hasShown && !isLoading && allSubjects.length > 0 && (
        <SubjectAttendanceFilters
          value={filters}
          onChange={setFilters}
          threshold={DEFAULT_SHORTAGE_THRESHOLD}
          subjectType={category}
          onSubjectType={setCategory}
          onClear={() => setCategory("ALL")}
        />
      )}

      {hasShown && !isLoading && (
        subjects.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center text-sm text-muted-foreground">
              {allSubjects.length === 0 ? `No attendance records for ${studentName} in this range.` : inCategory.length === 0 ? `No ${categoryLabel || ""} subjects for ${studentName} in this range.`.replace("No  ", "No ") : "No subjects match these filters."}
            </CardContent>
          </Card>
        ) : (
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/50 px-4 py-2">
              <p className="text-sm font-semibold uppercase tracking-wide text-foreground">Attendance Report for {shownRangeLabel}</p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => void downloadTableXlsx(exportData(), `${fileName}.xlsx`).catch(() => toast({ variant: "destructive", title: "Unable to download the Excel file" }))}>
                  <Download className="mr-1.5 h-3.5 w-3.5" />Excel
                </Button>
                <Button size="sm" variant="outline" onClick={() => void downloadTableDocx(exportData(), `${fileName}.docx`, { leftCols: [1], isRedCell: (v, col) => col === 4 && v !== "" && Number(v) < DEFAULT_SHORTAGE_THRESHOLD }).catch(() => toast({ variant: "destructive", title: "Unable to download the Document file" }))}>
                  <FileText className="mr-1.5 h-3.5 w-3.5" />Document
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline"><FileText className="mr-1.5 h-3.5 w-3.5" />PDF</Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => void downloadPdf(false).catch((e: Error) => toast({ variant: "destructive", title: e.message || "Unable to download the PDF" }))}>
                      Attendance Only
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void downloadPdf(true).catch((e: Error) => toast({ variant: "destructive", title: e.message || "Unable to download the PDF" }))}>
                      Attendance With Mid Marks
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
            {student && (
              <div className="flex items-start gap-4 border-b bg-muted/30 p-4">
              {student.photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- Storage URL with a token
                <img src={student.photoUrl} alt={`Photo of ${student.name}`} className="h-28 w-24 shrink-0 rounded-md border object-cover" />
              ) : (
                <div className="flex h-28 w-24 shrink-0 items-center justify-center rounded-md border bg-muted text-center text-xs text-muted-foreground">No photo</div>
              )}
              <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
                <div><span className="text-muted-foreground">Regd. No.</span> <span className="font-medium">{student.rollNumber || "—"}</span></div>
                <div><span className="text-muted-foreground">Name</span> <span className="font-medium">{student.name}</span></div>
                <div><span className="text-muted-foreground">Course</span> <span className="font-medium">{student.course || "—"}</span></div>
                <div><span className="text-muted-foreground">Branch</span> <span className="font-medium">{student.department}</span></div>
                <div><span className="text-muted-foreground">Year</span> <span className="font-medium">{student.year}</span></div>
                <div><span className="text-muted-foreground">Section</span> <span className="font-medium">{student.section || "—"}</span></div>
              </div>
              </div>
            )}
            <div className="space-y-4 p-4">
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="w-20 px-4 py-3">Sl.No.</th>
                      <th className="px-4 py-3">Subject</th>
                      <th className="w-28 px-4 py-3 text-center">Held</th>
                      <th className="w-28 px-4 py-3 text-center">Attend</th>
                      <th className="w-28 px-4 py-3 text-center">%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {groupByCategory(subjects).map((g) => (
                      <Fragment key={g.key}>
                        <SubjectBlockRow label={g.heading} colSpan={5} />
                        {g.rows.map((s, i) => (
                          <tr key={s.subjectId}>
                            <td className="px-4 py-2.5 text-muted-foreground">{i + 1}</td>
                            <td className="px-4 py-2.5 font-medium" title={s.subjectName}>{s.subjectName}</td>
                            <td className="px-4 py-2.5 text-center">{s.held}</td>
                            <td className="px-4 py-2.5 text-center">{s.attend}</td>
                            <td className="px-4 py-2.5 text-center"><PercentCell value={s.percent} /></td>
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
              {total && (
                <div className="grid grid-cols-[1fr_7rem_7rem_7rem] items-center rounded-lg border bg-muted/40 px-4 py-2.5 text-sm font-semibold">
                  <span className="text-xs uppercase tracking-wide text-muted-foreground">Total</span>
                  <span className="text-center">{total.held}</span>
                  <span className="text-center">{total.attend}</span>
                  <span className="text-center"><PercentCell value={total.percent} /></span>
                </div>
              )}
            </div>
          </Card>
        )
      )}
    </div>
  );
}
