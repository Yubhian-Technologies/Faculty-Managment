"use client";

import { useEffect, useMemo, useState } from "react";
import { BookOpen, CheckCircle2, ChevronDown, FileSpreadsheet, FileText, Printer, Search, XCircle } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { useAuth } from "@/hooks/useAuth";
import { downloadMultiTableDocx, downloadMultiTableXlsx, type MultiTableExport } from "@/lib/attendance/tableExport";
import { fileSafe } from "@/lib/studentAttendance/sectionReportExport";
import {
  SubjectRangeSummaryTables, type SubjectColumn, type SubjectRangeStudentRow,
} from "@/components/attendance/SubjectRangeSummaryTables";
import type { StudentAttendanceMark } from "@/types";
import { mergeRange, mergeRegister } from "@/lib/studentAttendance/allSections";
import { toRoman, yearSemesterLabel, yearAndSemesterOptionLabel } from "@/lib/academic/format";
import { FacultyPeriodRegisterTables, shortDate, type RegisterCellMode, type RegisterData } from "@/components/attendance/FacultyPeriodRegisterTables";
import { ClassStudentAttendanceDialog, type ClassStudentTarget } from "@/components/attendance/ClassStudentAttendanceDialog";
import { bfText, buildBook, periodLabel } from "@/lib/studentAttendance/subjectRegisterBook";
import type { MidRange } from "@/lib/studentAttendance/registerMids";
import { dmy } from "@/lib/utils";
import { downloadSubjectRegisterPdf, printSubjectRegister, type RegisterBookContext } from "@/lib/pdf/downloadSubjectRegister";

type View = "day" | "month" | "period" | "register" | "semester" | "tillnow";

/** The Section list's "All Sections" choice: every section of the picked department and year. */
const ALL = "ALL";

interface FacultySection {
  sectionId: string;
  label: string;
  studentCount: number;
  year?: number; // already returned by /api/college/class-work-records/sections
  department?: string;
  courseName?: string;
}

interface ClassWorkEntry { periodNumber: number; subjectName: string; classNotes: string }
interface DayStudentRow {
  studentId: string;
  rollNumber: string;
  name: string;
  statusByPeriod: Record<number, StudentAttendanceMark | null>;
}
interface DaySubject {
  subjectId: string;
  subjectName: string;
  periods: number[];
  overallPercentage: number;
  percentageByStudent: Record<string, number>;
}
interface DayData {
  classWork: ClassWorkEntry[];
  periods: number[];
  students: DayStudentRow[];
  subjects: DaySubject[];
}
interface RangeData { subjects: SubjectColumn[]; students: SubjectRangeStudentRow[] }

const MONTH_LABELS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const ddmmyyyy = (d: string) => d.split("-").reverse().join("-");

function Mark({ status }: { status: StudentAttendanceMark | null | undefined }) {
  if (status === "PRESENT") return <CheckCircle2 className="mx-auto h-5 w-5 text-emerald-500" aria-label="Present" />;
  if (status === "ABSENT") return <XCircle className="mx-auto h-5 w-5 text-red-500" aria-label="Loss of Pay" />;
  return <span className="text-muted-foreground">—</span>;
}

// A faculty member's attendance report for the sections they teach, on ONE
// page: pick a section and a view (Day / Month / Period / Semester / Till
// now), fill that view's inputs and press Load. Replaces the section ->
// month -> calendar -> date chain of pages. Data comes from
// /api/college/class-work-records, which is already scoped to the caller's
// own subjects in each section.
export function FacultyAttendanceReportView({ sections, includePrevious = false }: {
  sections: FacultySection[];
  /** Also offer the Register's subjects of finished semesters. */
  includePrevious?: boolean;
}) {
  const now = new Date();
  // Department -> Year -> Section: each list holds only what the one before it allows, and only what this faculty
  // is assigned to teach (the sections come from their own teaching assignments). A list with one choice is pre-picked.
  const branches = useMemo(() => [...new Set(sections.map((s) => s.department ?? "").filter(Boolean))].sort(), [sections]);
  const yearsIn = (dept: string) => [...new Set(sections.filter((s) => s.department === dept).map((s) => s.year).filter((y): y is number => !!y))].sort((a, b) => a - b);
  const onlyOne = <T,>(list: T[]) => (list.length === 1 ? list[0] : null);
  const [branch, setBranch] = useState(() => onlyOne(branches) ?? "");
  const [classYear, setClassYear] = useState(() => { const y = onlyOne(yearsIn(onlyOne(branches) ?? "")); return y ? String(y) : ""; });
  const classYears = branch ? yearsIn(branch) : [];
  const shown = branch && classYear
    ? sections.filter((s) => s.department === branch && s.year === Number(classYear)).sort((a, b) => a.label.localeCompare(b.label))
    : [];
  const [sectionId, setSectionId] = useState(sections.length === 1 ? sections[0].sectionId : "");
  const [view, setView] = useState<View>("month");
  const [date, setDate] = useState("");
  const [year, setYear] = useState(String(now.getFullYear()));
  const [month, setMonth] = useState(String(now.getMonth() + 1));
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [semester, setSemester] = useState("");
  const [semesters, setSemesters] = useState<number[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [loaded, setLoaded] = useState<{ view: View; label: string } | null>(null);
  const [dayData, setDayData] = useState<DayData | null>(null);
  const [rangeData, setRangeData] = useState<RangeData | null>(null);
  const [registerData, setRegisterData] = useState<RegisterData | null>(null);
  // The Register is for ONE subject: the faculty's subjects in the picked section, and the one chosen before loading.
  const [registerSubject, setRegisterSubject] = useState("");
  // Each Mid's sheet dates for the picked section (register?optionsOnly), offered as a "Mid" pick that fills From / To.
  const [registerMids, setRegisterMids] = useState<MidRange[]>([]);
  const [registerOptions, setRegisterOptions] = useState<{ assignmentId: string; subjectName: string; subjectCode: string }[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(false);
  // How the register's cells read (P / A like the register book, or the running count), and the absentees filter.
  const [cellMode, setCellMode] = useState<RegisterCellMode>("pa");
  const [absentOnly, setAbsentOnly] = useState(false);
  const [student, setStudent] = useState<ClassStudentTarget | null>(null);
  const [loadedRange, setLoadedRange] = useState<{ from: string; to: string } | null>(null);
  const { collegeInfo } = useCollegeInfo();
  const { user } = useAuth();

  const allSections = sectionId === ALL;
  const picked = allSections ? shown : shown.filter((s) => s.sectionId === sectionId);
  const sectionLabel = allSections ? "All Sections" : sections.find((s) => s.sectionId === sectionId)?.label ?? "";
  const yearOptions = [now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2, now.getFullYear() - 3];

  function reset() {
    setLoaded(null);
    setDayData(null);
    setRangeData(null);
    setRegisterData(null);
  }

  async function changeSection(id: string) {
    setSectionId(id);
    setSemester("");
    setSemesters([]);
    reset();
    // The Day view is one section at a time.
    if (id === ALL && view === "day") setView("month");
    try {
      const lists = await Promise.all((id === ALL ? shown.map((s) => s.sectionId) : [id]).map(async (sid) => {
        const res = await fetch(`/api/college/class-work-records?sectionId=${encodeURIComponent(sid)}&optionsOnly=true`);
        const json = (await res.json()) as { availableSemesters?: number[] };
        return json.availableSemesters ?? [];
      }));
      setSemesters([...new Set(lists.flat())].sort((a, b) => a - b));
    } catch {
      /* the Semester view just stays hidden */
    }
  }

  // Changing Department or Year clears the section (and the Year, for a new Department).
  function clearSection() { setSectionId(""); setSemesters([]); reset(); }
  function pickBranch(v: string) {
    setBranch(v);
    const y = onlyOne(yearsIn(v));
    setClassYear(y ? String(y) : "");
    clearSection();
  }
  function pickYear(v: string) { setClassYear(v); clearSection(); }

  function changeView(next: View) {
    setView(next);
    reset();
  }

  async function load() {
    if (!sectionId) { toast({ variant: "destructive", title: "Pick a section" }); return; }
    const params = new URLSearchParams({ sectionId });
    let label = "";
    // The period-wise register (the printed "Student Record :: Period Wise" sheet) has its own endpoint.
    if (view === "register") {
      if (!from || !to) { toast({ variant: "destructive", title: "Pick both a From and To date" }); return; }
      if (from > to) { toast({ variant: "destructive", title: "From date must be before the To date" }); return; }
      if (registerOptions.length > 1 && !registerSubject) { toast({ variant: "destructive", title: "Pick the subject" }); return; }
      setIsLoading(true);
      try {
        // All Sections: the subject is picked by its subject id and filtered here (each section has its own assignment).
        const subjectQuery = registerSubject && !allSections ? `&assignmentId=${encodeURIComponent(registerSubject)}` : "";
        // One section: also the register book's header + Assessment marks (withExtras).
        const extras = allSections ? "" : "&withExtras=1";
        const parts = await Promise.all(picked.map(async (s) => {
          const res = await fetch(`/api/college/class-work-records/register?sectionId=${encodeURIComponent(s.sectionId)}&from=${from}&to=${to}${subjectQuery}${extras}`);
          const json = (await res.json()) as RegisterData & { error?: string };
          if (!res.ok) throw new Error(json.error ?? "Unable to load the register");
          return { section: s.label, data: { subjects: json.subjects ?? [] } };
        }));
        setRegisterData(allSections ? mergeRegister(parts) : parts[0].data);
        setDayData(null);
        setRangeData(null);
        setLoaded({ view, label: `${ddmmyyyy(from)} to ${ddmmyyyy(to)}` });
        setLoadedRange({ from, to });
      } catch (e) {
        toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to load the register" });
      } finally {
        setIsLoading(false);
      }
      return;
    }
    if (view === "day") {
      if (!date) { toast({ variant: "destructive", title: "Pick a date" }); return; }
      params.set("year", String(Number(date.slice(0, 4))));
      params.set("month", String(Number(date.slice(5, 7))));
      params.set("date", date);
      label = ddmmyyyy(date);
    } else if (view === "month") {
      params.set("summary", "true");
      params.set("year", year);
      params.set("month", month);
      label = `${MONTH_LABELS[Number(month) - 1]} ${year}`;
    } else if (view === "period") {
      if (!from || !to) { toast({ variant: "destructive", title: "Pick both a From and To date" }); return; }
      if (from > to) { toast({ variant: "destructive", title: "From date must be before the To date" }); return; }
      params.set("summary", "true");
      params.set("from", from);
      params.set("to", to);
      label = `${ddmmyyyy(from)} to ${ddmmyyyy(to)}`;
    } else if (view === "semester") {
      if (!semester) { toast({ variant: "destructive", title: "Pick a semester" }); return; }
      params.set("summary", "true");
      params.set("semester", semester);
      label = `Sem ${yearSemesterLabel(Number(semester))}`;
    } else {
      params.set("summary", "true");
      params.set("allTime", "true");
      label = "Till now";
    }

    setIsLoading(true);
    try {
      // One request per section; any failure fails the report, so a list is never silently short of a section.
      const parts = await Promise.all(picked.map(async (s) => {
        params.set("sectionId", s.sectionId);
        const res = await fetch(`/api/college/class-work-records?${params.toString()}`);
        const data = (await res.json()) as Record<string, unknown> & { error?: string };
        if (!res.ok) throw new Error(data.error ?? "Unable to load report");
        return { section: s.label, data };
      }));
      const json = parts[0].data;
      if (view === "day") {
        setDayData({
          classWork: (json.classWork as ClassWorkEntry[]) ?? [],
          periods: (json.periods as number[]) ?? [],
          students: (json.students as DayStudentRow[]) ?? [],
          subjects: (json.subjects as DaySubject[]) ?? [],
        });
        setRangeData(null);
      } else {
        const ranges = parts.map((p) => ({ section: p.section, data: { subjects: (p.data.subjects as SubjectColumn[]) ?? [], students: (p.data.students as SubjectRangeStudentRow[]) ?? [] } }));
        setRangeData(allSections ? mergeRange(ranges) : ranges[0].data);
        setDayData(null);
        if (!allSections && Array.isArray(json.availableSemesters)) setSemesters(json.availableSemesters as number[]);
      }
      setLoaded({ view, label });
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to load report" });
    } finally {
      setIsLoading(false);
    }
  }

  // One period column belongs to exactly one subject; each subject gets one
  // "Attendance %" column just before its first period that day.
  const dayColumns = useMemo(() => {
    if (!dayData) return [];
    const bySubject = new Map<number, DaySubject>();
    for (const s of dayData.subjects) for (const p of s.periods) bySubject.set(p, s);
    const cols: ({ type: "percent"; subject: DaySubject } | { type: "period"; period: number })[] = [];
    let last: string | null = null;
    for (const p of dayData.periods) {
      const subj = bySubject.get(p);
      if (subj && subj.subjectId !== last) { cols.push({ type: "percent", subject: subj }); last = subj.subjectId; }
      cols.push({ type: "period", period: p });
    }
    return cols;
  }, [dayData]);

  useEffect(() => {
    if (view !== "register" || !sectionId) { setRegisterOptions([]); setRegisterMids([]); return; }
    let live = true;
    setOptionsLoading(true);
    type Option = { assignmentId: string; subjectId: string; subjectName: string; subjectCode: string; previous?: boolean };
    const ids = sectionId === ALL ? shown.map((s) => s.sectionId) : [sectionId];
    Promise.all(ids.map((id) => fetch(`/api/college/class-work-records/register?sectionId=${encodeURIComponent(id)}&optionsOnly=true`)
      .then((r) => (r.ok ? r.json() as Promise<{ subjects?: Option[]; mids?: MidRange[] }> : { subjects: [] as Option[], mids: [] as MidRange[] }))))
      .then((answers) => {
        if (!live) return;
        setRegisterMids(sectionId === ALL ? [] : answers[0]?.mids ?? []);
        const every = answers.flatMap((d) => d.subjects ?? []).filter((x) => includePrevious || !x.previous);
        const list = sectionId === ALL ? [...new Map(every.map((x) => [x.subjectId, { ...x, assignmentId: x.subjectId }])).values()] : every;
        setRegisterOptions(list);
        // One subject: nothing to choose. Several: the faculty picks (a pick that is no longer offered is dropped).
        setRegisterSubject((cur) => (list.length === 1 ? list[0].assignmentId : list.some((x) => x.assignmentId === cur) ? cur : ""));
      })
      .catch(() => { if (live) { setRegisterOptions([]); setRegisterMids([]); } })
      .finally(() => { if (live) setOptionsLoading(false); });
    return () => { live = false; };
    // `shown` follows the picked department and year, which clear sectionId when they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, sectionId, includePrevious]);

  const shownRegister = useMemo<RegisterData | null>(
    () => (registerData ? { subjects: registerSubject ? registerData.subjects.filter((x) => x.assignmentId === registerSubject) : registerData.subjects } : null),
    [registerData, registerSubject],
  );

  const views: { key: View; label: string }[] = [
    ...(allSections ? [] : [{ key: "day" as View, label: "Day" }]),
    { key: "month", label: "Month" },
    { key: "period", label: "Period" },
    { key: "register", label: "Register (period-wise)" },
    ...(semesters.length > 0 ? [{ key: "semester" as View, label: "Semester" }] : []),
    { key: "tillnow", label: "Till now" },
  ];

  const hasExportableData = Boolean(
    loaded && (
      (loaded.view === "day" && dayData && dayData.periods.length > 0 && dayData.students.length > 0)
      || (loaded.view === "register" && shownRegister && shownRegister.subjects.some((x) => x.students.length > 0 && x.columns.length > 0))
      || (loaded.view !== "day" && loaded.view !== "register" && rangeData && rangeData.subjects.length > 0 && rangeData.students.length > 0)
    ),
  );

  function buildExportDoc(): MultiTableExport | null {
    if (!loaded || !hasExportableData) return null;
    const viewTitle = views.find((v) => v.key === loaded.view)?.label ?? loaded.view;
    const college = collegeInfo
      ? { name: collegeInfo.name, address: collegeInfo.address, phone: collegeInfo.phone, logoUrl: collegeInfo.logoUrl }
      : undefined;
    const metaLines: [string, string][] = [
      ["Department", branch || "-"],
      ["Year / Section", `${classYear ? `${toRoman(Number(classYear))} Year ` : ""}${sectionLabel || "-"}${allSections ? ` (${picked.map((s) => s.label).join(", ")})` : ""}`],
      ["View", `${viewTitle} (${loaded.label})`],
      ["Date", new Date().toLocaleDateString("en-GB")],
      ...(user?.name ? [["Prepared by", user.name] as [string, string]] : []),
    ];

    if (loaded.view === "register" && shownRegister) {
      const pa = cellMode === "pa";
      const lead = allSections ? 4 : 3;
      return {
        title: pa ? "SUBJECT ATTENDANCE REGISTER" : "STUDENT RECORD :: PERIOD WISE ATTENDANCE REGISTER",
        college,
        metaLines,
        landscape: true,
        sections: shownRegister.subjects.filter((x) => x.students.length > 0).map((sub) => {
          const book = buildBook(sub.columns, sub.students);
          const blanks = Array.from({ length: lead }, () => "");
          const rows: (string | number)[][] = sub.students
            .map((st, i) => ({ st, i }))
            .filter(({ st }) => !absentOnly || st.cells.includes("A"))
            .map(({ st, i }, n) => {
              const r = book.rows[i];
              // Official permission (On Duty) is a circled P.
              const cells = (pa ? r.marks : st.cells).map((v) => (v === "OD" ? "Ⓟ" : v));
              return [n + 1, st.rollNumber, st.name, ...(allSections ? [st.section ?? ""] : []), ...(book.hasBf ? [bfText(r.bf)] : []), ...cells,
                ...(pa ? [r.held, r.attended, st.permission ?? 0, r.percent == null ? "-" : `${Math.floor(r.percent + 1e-9)}%`] : [])];
            });
          if (pa) {
            const bfBlank = book.hasBf ? [""] : [];
            rows.push([...blanks.slice(0, lead - 1), "No. of Abs.", ...bfBlank, ...book.absentByColumn, "", "", "", ""]);
            rows.push([...blanks.slice(0, lead - 1), "No. Present", ...bfBlank, ...book.presentByColumn, "", "", "", ""]);
          }
          return {
            heading: `${sub.subjectName}${sub.subjectCode ? ` (${sub.subjectCode})` : ""}`,
            headers: ["Sl.No", "Regd. No", "Student Name", ...(allSections ? ["Section"] : []),
              ...(book.hasBf ? [sub.broughtForward ? `B/F to ${shortDate(sub.broughtForward.to)} (Att/Held)` : "B/F (Att/Held)"] : []),
              ...sub.columns.map((c) => (pa ? `${shortDate(c.date)} ${periodLabel(c.periodNumber)}` : `${shortDate(c.date)} Period${c.periodNumber ?? ""} (${c.hours})`)),
              ...(pa ? ["Held", "Att.", "Permission", "%"] : [])],
            rows,
            leftCols: [2],
            notes: [pa
              ? "P = present, A = absent, Ⓟ = official permission (counted as attended), - = not on that class's list"
              : "A = absent, a number = classes attended so far, Ⓟ = official permission (counted as attended), - = not on that class's list",
              ...(book.hasBf ? ["B/F = classes attended / held before the app, from the college's Excel; counted in Held, Att. and %"] : [])],
            isRedCell: (v: unknown, col: number) => col >= lead && v === "A",
          };
        }),
        signatures: ["Faculty", "HOD", "Principal"],
      };
    }

    if (loaded.view === "day" && dayData) {
      const headers = [
        "S.No",
        "Registration Number",
        "Name",
        ...dayColumns.map((c) => c.type === "percent"
          ? `Attendance %${dayData.subjects.length > 1 ? ` (${c.subject.subjectName})` : ""}`
          : `Period ${c.period}`),
      ];
      const pctCols = new Set<number>();
      const periodCols = new Set<number>();
      dayColumns.forEach((c, idx) => {
        if (c.type === "percent") pctCols.add(3 + idx);
        else periodCols.add(3 + idx);
      });
      const markText = (status: StudentAttendanceMark | null | undefined) =>
        status === "PRESENT" ? "P" : status === "ABSENT" ? "A" : "-";
      const rows = dayData.students.map((s, idx) => [
        idx + 1,
        s.rollNumber,
        s.name,
        ...dayColumns.map((c) => c.type === "percent"
          ? `${c.subject.percentageByStudent[s.studentId] ?? 0}%`
          : markText(s.statusByPeriod[c.period])),
      ]);
      const notes: string[] = [];
      if (dayData.classWork.length > 0) {
        notes.push(
          `Class Work Record: ${dayData.classWork.map((c) => `${dayData.periods.length > 1 ? `P${c.periodNumber} (${c.subjectName}): ` : ""}${c.classNotes || "—"}`).join(" | ")}`,
        );
      }
      if (dayData.subjects.length > 0) {
        notes.push(
          dayData.subjects.map((subj) => `Overall Attendance${dayData.subjects.length > 1 ? ` (${subj.subjectName})` : ""}: ${subj.overallPercentage}%`).join("   |   "),
        );
      }
      notes.push("P = Present, A = Absent, - = Not Marked");
      return {
        title: "ATTENDANCE REGISTER — DAY VIEW",
        college,
        metaLines,
        sections: [{
          headers,
          rows,
          leftCols: [2],
          notes,
          isRedCell: (v, col) => (periodCols.has(col) && v === "A") || (pctCols.has(col) && Number(String(v).replace("%", "")) < 75),
        }],
        signatures: ["Faculty", "HOD", "Principal"],
      };
    }

    if (rangeData) {
      return {
        title: `ATTENDANCE REGISTER — ${viewTitle.toUpperCase()} VIEW`,
        college,
        metaLines,
        sections: rangeData.subjects.map((sub) => ({
          heading: sub.subjectName,
          headers: ["S.No", "Registration No.", "Name", ...(allSections ? ["Section"] : []), "Held", "Attend", "Permission", "%"],
          rows: rangeData.students.filter((s) => !allSections || s.bySubject[sub.assignmentId]).map((s, idx) => {
            const stat = s.bySubject[sub.assignmentId];
            return [
              idx + 1,
              s.rollNumber,
              s.name,
              ...(allSections ? [s.section ?? ""] : []),
              stat?.held ?? 0,
              stat?.attend ?? 0,
              stat?.permission ?? 0,
              stat?.percent != null ? Number(stat.percent.toFixed(2)) : "-",
            ];
          }),
          leftCols: [2],
          isRedCell: (v, col) => col === (allSections ? 7 : 6) && v !== "-" && Number(v) < 75,
        })),
        signatures: ["Faculty", "HOD", "Principal"],
      };
    }
    return null;
  }

  // The register book (one section only): every subject shown, one after another, as A4 landscape sheets.
  const bookSubjects = loaded?.view === "register" && !allSections && loadedRange && shownRegister
    ? shownRegister.subjects.filter((x) => x.students.length > 0 && x.columns.length > 0)
    : [];

  async function exportBook(kind: "pdf" | "print") {
    if (bookSubjects.length === 0 || !loadedRange) return;
    const ctx: RegisterBookContext = {
      college: collegeInfo, sectionLabel, year: classYear ? Number(classYear) : null, facultyName: user?.name,
      from: loadedRange.from, to: loadedRange.to, absentOnly,
    };
    setExporting(true);
    try {
      if (kind === "print") {
        for (const sub of bookSubjects) {
          if (!printSubjectRegister(sub, ctx)) { toast({ variant: "destructive", title: "Unable to open the print window. Allow pop-ups for this site and try again." }); break; }
        }
      } else {
        for (const sub of bookSubjects) await downloadSubjectRegisterPdf(sub, ctx);
      }
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? `Unable to prepare the register book: ${e.message}` : "Unable to prepare the register book." });
    } finally {
      setExporting(false);
    }
  }

  async function handleExport(kind: "xlsx" | "docx") {
    const doc = buildExportDoc();
    if (!doc || !loaded) return;
    setExporting(true);
    try {
      const subjectPart = loaded.view === "register" && registerSubject ? `_${registerData?.subjects.find((x) => x.assignmentId === registerSubject)?.subjectName ?? ""}` : "";
      const base = fileSafe(`Attendance_Register_${sectionLabel}${subjectPart}_${loaded.view}_${loaded.label}`);
      if (kind === "xlsx") await downloadMultiTableXlsx(doc, `${base}.xlsx`);
      else await downloadMultiTableDocx(doc, `${base}.docx`);
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? `Unable to export: ${e.message}` : "Unable to export attendance register." });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance Report"
        description="Select the required section and report view, then click Load Report to access detailed attendance records for the subjects assigned to you. View subject-wise attendance summaries, student attendance details, classes conducted, and classwork completed within the selected reporting period."
      />

      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label>Department</Label>
              <Select value={branch} onValueChange={pickBranch}>
                <SelectTrigger><SelectValue placeholder="Select a department" /></SelectTrigger>
                <SelectContent>
                  {branches.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Year</Label>
              <Select value={classYear} onValueChange={pickYear} disabled={!branch}>
                <SelectTrigger><SelectValue placeholder={branch ? "Select a year" : "Select a department first"} /></SelectTrigger>
                <SelectContent>
                  {classYears.map((y) => <SelectItem key={y} value={String(y)}>{toRoman(y)} Year</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Section</Label>
              <Select value={sectionId} onValueChange={(v) => void changeSection(v)} disabled={shown.length === 0}>
                <SelectTrigger><SelectValue placeholder={classYear ? "Select a section" : "Select a year first"} /></SelectTrigger>
                <SelectContent>
                  {shown.length > 1 && <SelectItem value={ALL}>All Sections</SelectItem>}
                  {shown.map((s) => (
                    <SelectItem key={s.sectionId} value={s.sectionId}>{s.label} · {s.studentCount} students</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label>View</Label>
              <Select value={view} onValueChange={(v) => changeView(v as View)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {views.map((v) => <SelectItem key={v.key} value={v.key}>{v.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            {view === "day" && (
              <div className="space-y-1.5">
                <Label>Date</Label>
                <Input type="date" value={date} onChange={(e) => { setDate(e.target.value); reset(); }} />
              </div>
            )}
            {view === "month" && (
              <>
                <div className="space-y-1.5">
                  <Label>Month</Label>
                  <Select value={month} onValueChange={(v) => { setMonth(v); reset(); }}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MONTH_LABELS.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Year</Label>
                  <Select value={year} onValueChange={(v) => { setYear(v); reset(); }}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {yearOptions.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
            {view === "register" && registerMids.length > 0 && (
              <div className="space-y-1.5">
                <Label>Mid</Label>
                <Select
                  value={((m) => (m ? `${m.semester}-${m.midNumber}` : "custom"))(registerMids.find((m) => m.from === from && m.to === to))}
                  onValueChange={(v) => {
                    const m = registerMids.find((x) => `${x.semester}-${x.midNumber}` === v);
                    if (m) { setFrom(m.from); setTo(m.to); reset(); }
                  }}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="custom">Custom Dates</SelectItem>
                    {registerMids.map((m) => (
                      <SelectItem key={`${m.semester}-${m.midNumber}`} value={`${m.semester}-${m.midNumber}`}>
                        {new Set(registerMids.map((x) => x.semester)).size > 1 ? `Semester ${m.semester} · ` : ""}Mid {m.midNumber} ({dmy(m.from)} – {dmy(m.to)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {(view === "period" || view === "register") && (
              <>
                <div className="space-y-1.5">
                  <Label>From</Label>
                  <Input type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); reset(); }} />
                </div>
                <div className="space-y-1.5">
                  <Label>To</Label>
                  <Input type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); reset(); }} />
                </div>
              </>
            )}
            {view === "register" && sectionId && (
              <div className="space-y-1.5">
                <Label>Subject</Label>
                <Select
                  value={registerSubject}
                  onValueChange={(v) => { setRegisterSubject(v); reset(); }}
                  disabled={optionsLoading || registerOptions.length === 0}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={optionsLoading ? "Loading..." : registerOptions.length === 0 ? "No classes posted yet" : "Select a subject"} />
                  </SelectTrigger>
                  <SelectContent>
                    {registerOptions.map((x) => (
                      <SelectItem key={x.assignmentId} value={x.assignmentId}>{x.subjectName}{x.subjectCode ? ` (${x.subjectCode})` : ""}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {view === "semester" && (
              <div className="space-y-1.5">
                <Label>Semester</Label>
                <Select value={semester} onValueChange={(v) => { setSemester(v); reset(); }}>
                  <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                  <SelectContent>
                    {semesters.map((s) => <SelectItem key={s} value={String(s)}>{yearAndSemesterOptionLabel(s)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void load()} disabled={!sectionId || isLoading}>
              <Search className="mr-2 h-4 w-4" />{isLoading ? "Loading…" : "Load Report"}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" disabled={!hasExportableData || exporting}>
                  {exporting ? "Preparing…" : "Export"}<ChevronDown className="ml-1.5 h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void handleExport("xlsx")}>
                  <FileSpreadsheet className="mr-2 h-4 w-4" />Excel (.xlsx)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void handleExport("docx")}>
                  <FileText className="mr-2 h-4 w-4" />Document (.docx)
                </DropdownMenuItem>
                {bookSubjects.length > 0 && (
                  <>
                    <DropdownMenuItem onSelect={() => void exportBook("pdf")}>
                      <BookOpen className="mr-2 h-4 w-4" />Register Book (PDF)
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void exportBook("print")}>
                      <Printer className="mr-2 h-4 w-4" />Print Register Book
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </CardContent>
      </Card>

      {!loaded ? (
        <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          Pick a section and a view above, then press Load Report.
        </div>
      ) : loaded.view === "register" && registerData && shownRegister ? (
        registerData.subjects.length === 0 ? (
          <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">
            You have not posted any attendance for {sectionLabel} · {loaded.label}.
          </CardContent></Card>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Show cells as">
                <Button type="button" size="sm" variant={cellMode === "pa" ? "default" : "ghost"} aria-pressed={cellMode === "pa"} onClick={() => setCellMode("pa")}>P / A</Button>
                <Button type="button" size="sm" variant={cellMode === "count" ? "default" : "ghost"} aria-pressed={cellMode === "count"} onClick={() => setCellMode("count")}>Count</Button>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4" checked={absentOnly} onChange={(e) => setAbsentOnly(e.target.checked)} />
                Only Students Absent at Least Once
              </label>
            </div>
            <p className="text-xs text-muted-foreground">Click a student&apos;s name to view their attendance in other subjects.</p>
            <FacultyPeriodRegisterTables
              data={shownRegister} mode={cellMode} absentOnly={absentOnly}
              onStudent={(s, sub) => {
                // "All Sections" rows carry their section's label instead of one picked section.
                const id = allSections ? sections.find((x) => x.label === s.section)?.sectionId : sectionId;
                if (id) setStudent({ sectionId: id, subjectId: sub.subjectId, studentId: s.id, name: s.name, rollNumber: s.rollNumber });
              }}
            />
            <ClassStudentAttendanceDialog target={student} onClose={() => setStudent(null)} />
          </div>
        )
      ) : loaded.view === "day" && dayData ? (
        dayData.periods.length === 0 || dayData.students.length === 0 ? (
          <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">
            No attendance record for {sectionLabel} on {loaded.label}.
          </CardContent></Card>
        ) : (
          <>
            <Card>
              <CardContent className="space-y-3 py-5">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Date</p>
                  <p className="text-sm font-semibold">{loaded.label}</p>
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Class Work Record</p>
                  {dayData.classWork.map((c) => (
                    <p key={c.periodNumber} className="text-sm">
                      {dayData.periods.length > 1 && <span className="font-semibold">Period {c.periodNumber} ({c.subjectName}): </span>}
                      {c.classNotes || "—"}
                    </p>
                  ))}
                </div>
              </CardContent>
            </Card>
            {dayData.subjects.length > 0 && (
              <div className="flex flex-wrap gap-3">
                {dayData.subjects.map((subj) => (
                  <div key={subj.subjectId} className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm text-blue-900">
                    Overall Attendance{dayData.subjects.length > 1 ? ` — ${subj.subjectName}` : ""}: <strong>{subj.overallPercentage}%</strong>
                  </div>
                ))}
              </div>
            )}
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Registration Number</th>
                      <th className="px-4 py-3">Name</th>
                      {dayColumns.map((c) => c.type === "percent"
                        ? <th key={`pct-${c.subject.subjectId}`} className="px-4 py-3 text-center">Attendance %{dayData.subjects.length > 1 ? ` (${c.subject.subjectName})` : ""}</th>
                        : <th key={`p-${c.period}`} className="px-4 py-3 text-center">Period {c.period}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {dayData.students.map((s, i) => (
                      <tr key={`${s.rollNumber}-${i}`}>
                        <td className="px-4 py-2.5">{s.rollNumber}</td>
                        <td className="px-4 py-2.5 font-medium">{s.name}</td>
                        {dayColumns.map((c) => c.type === "percent"
                          ? <td key={`pct-${c.subject.subjectId}`} className="px-4 py-2.5 text-center font-semibold">{c.subject.percentageByStudent[s.studentId] ?? 0}%</td>
                          : <td key={`p-${c.period}`} className="px-4 py-2.5 text-center"><Mark status={s.statusByPeriod[c.period]} /></td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )
      ) : rangeData ? (
        rangeData.subjects.length === 0 || rangeData.students.length === 0 ? (
          <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">
            No attendance record for {sectionLabel} · {loaded.label}.
          </CardContent></Card>
        ) : (
          <SubjectRangeSummaryTables subjects={rangeData.subjects} students={rangeData.students} />
        )
      ) : null}
    </div>
  );
}
