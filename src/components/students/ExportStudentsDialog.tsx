"use client";

import { compareStudentsBySectionThenRoll } from "@/lib/students/listOrder";
import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { departmentsOfferingCourse, yearOptionsForCourse, yearOptionsForDepartment } from "@/components/students/RosterFieldInputs";
import { PRIMARY_ROSTER_FIELDS, ROSTER_DETAIL_GROUPS, ROSTER_FIELDS, rosterFieldDisplay, type RosterField } from "@/lib/students/rosterFields";
import { REDACTED_FOR_DEPARTMENT_ROLES } from "@/lib/students/listProjection";
import { admissionDisplay, courseYearLabel, studentEntryType } from "@/lib/students/principalView";
import type { Course, Department, StudentListItem } from "@/types";

// Students > Export (College Office, Principal / VP, HOD): every student matching the picked Course(s) ->
// Department(s) -> Year(s) and Status, as an Excel file with the picked column groups. Regd. Nos and phone numbers
// stay text; dates are DD/MM/YYYY.
//  - mode "college" (College Office, Principal / VP): GET /api/college/students?export=1 (server filters, full record).
//  - mode "hod": GET /api/college/students?selectAll=1 - the HOD's own roster only (server-scoped, sensitive fields
//    already removed), filtered here; those columns are not offered.

const STATUSES = [
  { value: "REGULAR", label: "Regular" }, { value: "DETAINED", label: "Detained" },
  { value: "DISCONTINUED", label: "Discontinued" }, { value: "GRADUATED", label: "Graduated" },
];
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];
const yearLabel = (y: number) => `${ROMAN[y] ?? y} Year`;

type Extra = { key: string; label: string; value: (s: StudentListItem) => string };
const EXTRAS: Extra[] = [
  { key: "section", label: "Section", value: (s) => s.section || "" },
  { key: "secondaryDepartment", label: "Core Department", value: (s) => (s as { secondaryDepartment?: string }).secondaryDepartment || "" },
  { key: "status", label: "Status", value: (s) => STATUSES.find((x) => x.value === (s.status || "REGULAR"))?.label ?? String(s.status ?? "") },
  { key: "mentor", label: "Counsellor", value: (s) => String((s as { mentorName?: string }).mentorName ?? "") },
];

interface Group { id: string; title: string; fields: RosterField[]; extras?: Extra[] }

export function ExportStudentsDialog({
  open, onOpenChange, mode, departments, courses, years, mergeCourseColumn = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "college" | "hod";
  /** Departments to offer (the HOD's own for mode "hod"). */
  departments: Department[];
  courses: Course[];
  /** Year fallback when a course has no length (empty = 1..the longest course). */
  years?: number[];
  /** Course, Department, Year and Section as one "Course and Year of Study" column (Principal / VP / College Admin, Office, HOD). */
  mergeCourseColumn?: boolean;
}) {
  const [pickCourses, setPickCourses] = useState<string[]>([]);
  const [pickDepts, setPickDepts] = useState<string[]>([]);
  const [pickYears, setPickYears] = useState<string[]>([]);
  const [pickStatus, setPickStatus] = useState<string[]>(["REGULAR"]);
  const [busy, setBusy] = useState(false);
  // What the last download left out; the dialog stays open on it, so a short file is never taken as the whole.
  const [incomplete, setIncomplete] = useState("");

  // HOD: what the Principal hides from HODs (Student Data Visibility); the standard list while nothing is saved.
  const [chosenHidden, setChosenHidden] = useState<string[] | null>(null);
  useEffect(() => {
    if (!open || mode !== "hod") return;
    fetch("/api/college/settings/student-visibility")
      .then((r) => (r.ok ? (r.json() as Promise<{ mine?: string[] | null }>) : null))
      .then((d) => setChosenHidden(d?.mine ?? null))
      .catch(() => undefined);
  }, [open, mode]);
  const hidden = useMemo(() => new Set<string>(mode === "hod" ? chosenHidden ?? REDACTED_FOR_DEPARTMENT_ROLES : []), [mode, chosenHidden]);
  const groups = useMemo<Group[]>(() => {
    const byKey = new Map(ROSTER_FIELDS.map((f) => [f.key, f]));
    const out: Group[] = [{ id: "identity", title: "Student, Class & Counsellor", fields: PRIMARY_ROSTER_FIELDS.filter((f) => !hidden.has(f.key)), extras: EXTRAS }];
    for (const g of ROSTER_DETAIL_GROUPS) {
      const fields = g.keys.map((k) => byKey.get(k)).filter((f): f is RosterField => !!f && !hidden.has(f.key));
      if (fields.length) out.push({ id: g.title, title: g.title, fields });
    }
    if (!mergeCourseColumn) return out;
    // Course, Department, Current year of Study and Section become one column, where Course was.
    const [identity, ...rest] = out;
    const merged: RosterField = { key: "courseAndYear", label: "Course and Year of Study", kind: "text" };
    return [{
      ...identity,
      fields: identity.fields.flatMap((f) => (f.key === "course" ? [merged] : f.key === "department" || f.key === "year" ? [] : [f])),
      extras: identity.extras?.filter((e) => e.key !== "section" && e.key !== "secondaryDepartment"), // Core Department is already a field
    }, ...rest];
  }, [hidden, mergeCourseColumn]);
  const [pickGroups, setPickGroups] = useState<string[]>(["identity", "Contact & Address", "Family & Guardian"]);

  const fallbackYears = useMemo(() => {
    if (years?.length) return years;
    const max = Math.max(4, ...courses.map((c) => Number((c as { durationYears?: number }).durationYears) || 0));
    return Array.from({ length: max }, (_, i) => i + 1);
  }, [years, courses]);
  const active = useMemo(() => departments.filter((d) => d.isActive !== false).sort((a, b) => a.name.localeCompare(b.name)), [departments]);
  const courseNames = useMemo(() => [...new Set(courses.map((c) => c.name))].sort(), [courses]);
  const deptOptions = useMemo(() => {
    if (!pickCourses.length) return mode === "hod" ? active : [];
    const ids = new Set(pickCourses.flatMap((c) => departmentsOfferingCourse(departments, courses, c).map((d) => d.id)));
    return active.filter((d) => ids.has(d.id));
  }, [pickCourses, active, departments, courses, mode]);
  const depts = pickDepts.filter((n) => deptOptions.some((d) => d.name === n));
  const yearOptions = useMemo(() => {
    const cs = pickCourses.length ? pickCourses : [""];
    const set = new Set<number>();
    if (depts.length) { for (const d of depts) for (const c of cs) for (const y of yearOptionsForDepartment(departments, courses, d, c, fallbackYears)) set.add(y); }
    else if (pickCourses.length) { for (const c of pickCourses) for (const y of yearOptionsForCourse(courses, c, fallbackYears)) set.add(y); }
    else return fallbackYears;
    return [...set].sort((a, b) => a - b);
  }, [pickCourses, depts, departments, courses, fallbackYears]);
  const yrs = pickYears.filter((y) => yearOptions.includes(Number(y)));

  const toggle = (set: React.Dispatch<React.SetStateAction<string[]>>) => (v: string) => set((p) => (p.includes(v) ? p.filter((x) => x !== v) : [...p, v]));

  async function load(): Promise<{ rows: StudentListItem[]; missing: string }> {
    if (mode === "college") {
      const p = new URLSearchParams({ export: "1" });
      if (mergeCourseColumn) p.set("sem", "1");
      if (pickCourses.length) p.set("courses", pickCourses.join(","));
      if (depts.length) p.set("departments", depts.join(","));
      if (yrs.length) p.set("years", yrs.join(","));
      if (pickStatus.length) p.set("statuses", pickStatus.join(","));
      const res = await fetch(`/api/college/students?${p}`);
      const j = (await res.json()) as { students?: StudentListItem[]; total?: number; truncated?: boolean; error?: string };
      if (!res.ok) throw new Error(j.error ?? "Unable to export the students.");
      return { rows: j.students ?? [], missing: j.truncated ? `Only the first ${j.students?.length} of ${j.total} matching students are in the file. Narrow the filters and export the rest separately.` : "" };
    }
    const res = await fetch(`/api/college/students?selectAll=1${mergeCourseColumn ? "&sem=1" : ""}`);
    const j = (await res.json()) as { students?: StudentListItem[]; truncated?: boolean; error?: string };
    if (!res.ok) throw new Error(j.error ?? "Unable to export the students.");
    const rows = (j.students ?? []).filter((s) => {
      const sec = (s as { secondaryDepartment?: string }).secondaryDepartment ?? "";
      return (!pickCourses.length || pickCourses.includes(String(s.course ?? "")))
        && (!depts.length || depts.includes(s.department) || depts.includes(sec))
        && (!yrs.length || yrs.includes(String(s.year)))
        && (!pickStatus.length || pickStatus.includes(String(s.status || "REGULAR")));
    });
    // The HOD list is cut before these filters are applied, so narrowing them does not bring the rest back.
    return { rows, missing: j.truncated ? `Your list is longer than one export can read (the first ${j.students?.length} students were read), so some matching students may be missing. Check the counts on the Students page.` : "" };
  }

  async function run() {
    const chosen = groups.filter((g) => pickGroups.includes(g.id));
    if (!chosen.length) { toast({ variant: "destructive", title: "Select at least one group of columns." }); return; }
    setBusy(true);
    setIncomplete("");
    try {
      const { rows, missing } = await load();
      if (!rows.length) { setIncomplete(missing); toast({ variant: "destructive", title: "No students match the selected filters." }); return; }
      const sorted = [...rows].sort(compareStudentsBySectionThenRoll);
      const fields = chosen.flatMap((g) => g.fields);
      const extras = chosen.flatMap((g) => g.extras ?? []);
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Students", { views: [{ state: "frozen", ySplit: 1 }] });
      const headers = ["S.No", ...fields.map((f) => f.label), ...extras.map((e) => e.label)];
      ws.columns = headers.map((h) => ({ header: h, width: Math.min(40, Math.max(10, h.length + 2)) }));
      const cell = (f: RosterField, s: StudentListItem) => {
        if (f.key === "courseAndYear") return courseYearLabel(s, departments);
        if (f.key === "studentType") return studentEntryType(s);
        if (f.key === "admissionType") return admissionDisplay(s);
        return f.kind === "date" ? dmy(rosterFieldDisplay(f, s)) : rosterFieldDisplay(f, s);
      };
      sorted.forEach((s, i) => {
        ws.addRow([i + 1, ...fields.map((f) => cell(f, s)), ...extras.map((e) => e.value(s))]);
      });
      // The merged column needs more room than its header.
      const mergedAt = fields.findIndex((f) => f.key === "courseAndYear");
      if (mergedAt >= 0) ws.getColumn(mergedAt + 2).width = 30;
      ws.getRow(1).font = { bold: true };
      // Text, never numbers: Regd. Nos, phone, Aadhaar and account numbers must not turn into 9.18E+09.
      ws.eachRow((row, n) => { if (n > 1) row.eachCell((c, col) => { if (col > 1) c.numFmt = "@"; }); });
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
      // Said inside the file too, for whoever it is passed on to. A sheet of its own, so the data stays a clean table.
      if (missing) wb.addWorksheet("Incomplete Export").addRow([missing]);
      const blob = new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `Students_${dmy(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())).replace(/\//g, "-")}${missing ? "_INCOMPLETE" : ""}.xlsx`;
      a.click();
      URL.revokeObjectURL(a.href);
      const count = `${sorted.length} student${sorted.length === 1 ? "" : "s"} exported`;
      if (missing) { setIncomplete(missing); toast({ variant: "destructive", title: `${count}. The export is incomplete.` }); return; }
      toast({ variant: "success", title: `${count}.` });
      onOpenChange(false);
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message || "Unable to export the students." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) { setIncomplete(""); onOpenChange(o); } }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Export Students</DialogTitle>
          <DialogDescription>
            {mode === "hod" ? "Your departments' students. " : ""}Leave a filter empty to include all. The file is Excel (.xlsx), sorted by year, department, section and Regd. No.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-5 overflow-y-auto pr-1">
          <ChipGroup title="Course" options={courseNames.map((n) => ({ value: n, label: n, code: courses.find((c) => c.name === n)?.code }))} selected={pickCourses} onToggle={toggle(setPickCourses)} onClear={() => setPickCourses([])} />
          <ChipGroup title="Department" hint={mode === "college" && !pickCourses.length ? "Select a course above first - department options will appear here." : pickCourses.length ? "Departments offering the selected course(s)." : undefined}
            options={deptOptions.map((d) => ({ value: d.name, label: d.name, code: d.code }))} selected={depts} onToggle={toggle(setPickDepts)} onClear={() => setPickDepts([])} />
          <ChipGroup title="Year" options={yearOptions.map((y) => ({ value: String(y), label: yearLabel(y) }))} selected={yrs} onToggle={toggle(setPickYears)} onClear={() => setPickYears([])} columns={3} />
          <ChipGroup title="Status" options={STATUSES} selected={pickStatus} onToggle={toggle(setPickStatus)} onClear={() => setPickStatus([])} columns={4} />
          <ChipGroup title="Columns" hint={mode !== "hod" ? undefined : chosenHidden ? "Details hidden from HODs are not included." : "Bank, Aadhaar, caste / religion and admission scores are not included for the HOD."}
            options={groups.map((g) => ({ value: g.id, label: `${g.title} (${g.fields.length + (g.extras?.length ?? 0)})` }))} selected={pickGroups}
            onToggle={toggle(setPickGroups)} onClear={() => setPickGroups(groups.map((g) => g.id))} clearLabel="All" emptyLabel="None" columns={2} />
        </div>
        {incomplete && (
          <p role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive">
            <span className="font-semibold">Incomplete Export.</span> {incomplete}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => { setIncomplete(""); onOpenChange(false); }}>{incomplete ? "Close" : "Cancel"}</Button>
          <Button loading={busy} onClick={() => void run()}><Download className="mr-2 h-4 w-4" />Export Excel</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChipGroup({ title, hint, options, selected, onToggle, onClear, columns, clearLabel = "Clear", emptyLabel = "All" }: {
  title: string; hint?: string; options: { value: string; label: string; code?: string }[]; selected: string[];
  onToggle: (v: string) => void; onClear: () => void; columns?: number; clearLabel?: string; emptyLabel?: string;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <p className="text-sm font-medium">{title}</p>
        <span className="text-xs text-muted-foreground">
          {selected.length === 0 ? emptyLabel : `${selected.length} selected`}
          <button type="button" onClick={onClear} className="ml-2 text-primary hover:underline">{clearLabel}</button>
        </span>
      </div>
      {hint && <p className="mb-2 text-xs text-muted-foreground">{hint}</p>}
      {options.length === 0 ? <p className="rounded-lg border p-3 text-xs text-muted-foreground">No options for the selection above.</p> : (
        <div className="grid max-h-48 gap-x-4 gap-y-2 overflow-y-auto rounded-lg border p-3" style={columns ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined}>
          {options.map((o) => (
            <label key={o.value} className="flex cursor-pointer items-start gap-2 text-sm">
              <Checkbox className="mt-0.5 shrink-0" checked={selected.includes(o.value)} onCheckedChange={() => onToggle(o.value)} />
              <span className="min-w-0">{o.code && <Badge variant="secondary" className="mr-1.5 px-1.5 py-0 align-middle text-[10px]">{o.code}</Badge>}<span className="break-words align-middle">{o.label}</span></span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
