"use client";

import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { Download, Upload, CheckCircle2, XCircle, FileSpreadsheet, ArrowLeft, AlertTriangle, Pencil } from "lucide-react";
import { FailedRowsDownload } from "@/components/shared/FailedRowsDownload";
import { ImportProgress } from "@/components/import/ImportProgress";
import { parseCSV, parseExcelFile, readFileAsText } from "@/lib/utils/csv";
import { resolveStudentImportHeaders, normalizeStudentImportRow } from "@/lib/students/importHeaders";
import { ROSTER_FIELDS, ROSTER_SAMPLE_ROWS, EDITABLE_ROSTER_FIELDS, rosterFormToPayload } from "@/lib/students/rosterFields";
import { RosterFormFields, FieldInput, secondaryDepartmentOptions, isSecondaryDepartmentRequired } from "@/components/students/RosterFieldInputs";
import { resolveDepartmentByNameOrCode, resolveCourseByNameOrCode } from "@/lib/departments/codeOrNameResolver";
import { freshmanPickerDepartmentNames, isValidYear1LandingDepartment, type DepartmentWithId } from "@/lib/college/academicStructure";
import type { Department, Course, AcademicYear } from "@/types";
import { selectableYears } from "@/lib/college/courseYears";

// When arriving from a section card's "Add Students" button, Department and
// Academic Year are already known via the URL - those 2 are fixed for the
// whole file instead of being asked of every row. Course still isn't known
// this way (no Course picker in this flow), so it stays a per-row column -
// see LOCKED_KEY_SET below.
//
// ─── Template definition ───────────────────────────────────────────────
// Every required column is required so a single file can cover the whole
// college's intake, across every department, in one go.

// The Office only knows a fresh student's basic details and which branch
// (department) they're admitted into - section is still assigned later by the
// department (the sub-HOD divides students into sections), so it's
// deliberately NOT a column here. A row needs a Regd. No OR a Student Mobile
// No - either one is enough; both are unique across all colleges when given.
//
// The file may be the downloaded template OR the college's own admission
// sheet (Sl.No, Roll.No, Admission.No, Student Name ...) - see
// lib/students/importHeaders.ts for how that sheet's wording is read.
//
// "Branch" is still accepted as an alternate header for Department. "Course"
// is NOT: the admission sheet carries both columns (programme in one, branch
// in the other), so treating them as the same field would map a row's B.Tech
// onto its department and make the file unimportable. When given, Course is
// resolved (full name or short Code, same as Department) against the courses
// the row's own Department actually offers, and the row is rejected if it
// doesn't match one - never stored as unvalidated free text. A sheet that
// only has a Course column and no Department will now fail the
// required-column check rather than quietly reading its programme as a branch.
//
// Photo is not collected via this import at all - photos are uploaded on the Upload photos tab
// for an image asset; it would need its own per-student feature.
// Derived from the shared roster field spec (src/lib/students/rosterFields.ts)
// so the template, the Office students page's detail view, and its Add/Edit
// forms can never drift apart - adding a column there adds it here.
const ROLL_SAMPLE = "Regd. No or Student Mobile No is required (either one is enough); the student's unique Regd. No - must not be used by any other student";
const MOBILE_SAMPLE = "Regd. No or Student Mobile No is required (either one is enough); 10-digit mobile starting 6-9 - must be different for every student in every college (it is how a Regd. No can be matched to a student later)";
// Regd. No and Student Mobile No are not individually required here: a row needs at least ONE of them (see rowNeedsRollOrMobile).
const EITHER_KEYS = new Set(["rollNumber", "mobileNo"]);
const COLUMNS = ROSTER_FIELDS.map((f) => ({
  key: f.key,
  label: f.label,
  required: EITHER_KEYS.has(f.key) ? false : !!f.required,
  sample: f.key === "rollNumber" ? ROLL_SAMPLE : f.key === "mobileNo" ? MOBILE_SAMPLE : f.sample ?? "",
  ...(f.aliases ? { aliases: f.aliases } : {}),
}));

// Course/Department/Academic Year are picked once via a mandatory dropdown, for the whole
// file — never typed per-row. A misspelled or differently-worded value
// for one of these three (e.g. "CSE" vs "Computer Science and Engineering")
// was the most common way a row failed to resolve. Reuses the exact same
// field defs (and FieldInput's own narrowing/validation) as the Add/Edit form.
const PICKER_KEYS = ["course", "department", "year"] as const;

// Core Department is picked the same way, in the same Step 1 card - NOT one
// of PICKER_KEYS above (which drives the dropdown-mode template exclusion
// below; Core Department is excluded from BOTH modes instead, via the
// *_KEY_SET sets, since - unlike Course/Department/Year - it's skipped even
// in the locked-from-section flow, which has no picker card at all: a
// student arriving from a section card already has a real section, past the
// freshman pre-registration stage Core Department exists for). Rendered via
// the exact same FieldInput component the Add/Edit form uses for this field,
// so it already: only appears once the chosen Department actually feeds
// branches, clears itself when Department/Course change underneath it, and
// marks itself required for a 1st-year landing under a shared/Basic Science
// department - see FieldInput's own "secondaryDepartment" branch and
// isSecondaryDepartmentRequired. Order matches the Add/Edit form's own
// Identity block (Course -> Department -> Core Department -> Year).
const STEP1_FIELD_KEYS = ["course", "department", "secondaryDepartment", "year"];
const STEP1_FIELDS = STEP1_FIELD_KEYS.map((k) => ROSTER_FIELDS.find((f) => f.key === k)!);

// These fields are always supplied via the mandatory dropdown, never per-row.
const PICKER_KEY_SET = new Set<string>([...PICKER_KEYS, "secondaryDepartment"]);
// Optional login password, one per row. It is NOT a stored roster field (it is not in
// ROSTER_FIELDS, so no Add/Edit form or detail view ever shows it): the server hands
// it to Firebase Auth only, to create that student's login with exactly this password.
// The sample cell is deliberately blank so the template's guidance row can never
// create a login.
const PASSWORD_COLUMN = {
  key: "loginPassword",
  label: "Login Password (optional)",
  required: false,
  sample: "",
  aliases: ["Login Password", "Password", "Initial Password", "Student Password"],
};
const TEMPLATE_COLUMNS = [...COLUMNS.filter((c) => !PICKER_KEY_SET.has(c.key)), PASSWORD_COLUMN];

// Section-locked mode (arriving from a section card's own "Add Students"
// button) only ever supplies Department/Year via the URL - it has no Course
// picker, so Course must stay a per-row template column there, unlike the
// dropdown-driven mode above which supplies all three. Core Department is
// excluded here too - see the comment above STEP1_FIELD_KEYS.
const LOCKED_KEY_SET = new Set(["department", "year", "secondaryDepartment"]);
const LOCKED_TEMPLATE_COLUMNS = [...COLUMNS.filter((c) => !LOCKED_KEY_SET.has(c.key)), PASSWORD_COLUMN];

const HINTS = [
  "Course, Department and Current year of Study are selected once above — they are not columns in the file. Name and at least one of Regd. No or Student Mobile No are the required fields in the file.",
  "You can upload the downloaded template or your college's own admission sheet (Sl.No, Roll.No, Admission.No, Student Name ... Mother Mobile.No) as it is - its columns are recognised, Sl.No is ignored, Category is read as Caste and its Caste as Sub Caste, and dates typed as DD-MM-YYYY are accepted.",
  "Each row needs a Regd. No (Reg No) OR a Student Mobile No - either one is enough. A row with neither is skipped.",
  "Regd. No (Reg No), when given, must not be used by any other student in ANY college (or by another row in the same file) - upper/lower case, spaces and dashes don't make a Regd. No different. It is the student's login username, so a student with no Regd. No can't get a login until one is added. A row with an already-used Regd. No is skipped.",
  "Student Mobile No, when given, is a 10-digit number (starting 6-9) that no other student in ANY college has - \"+91\", spaces and dashes are ignored. A row with an invalid or already-used Student Mobile No is skipped. Leave it blank only if the row has a Regd. No.",
  "Login Password (optional): when a row has one, that student's login is created with exactly this password (at least 8 characters, no leading/trailing space) and they sign in with their Regd. No and it. It is never saved anywhere readable; students can change it, and you can reset it later. Leave it blank to create logins afterwards from the Students list.",
  "Name (as per SSC): enter the name exactly as it appears on the student's SSC (10th) certificate - this is the name used on statutory/academic paperwork.",
  "Section is NOT collected here - the department assigns it later (the sub-HOD divides students into sections). Every student is imported as \"unassigned\" until then.",
  "Core Department (the real branch a 1st-year is pre-registered to while under a shared/Basic Science department) isn't a column in the file either - it's picked once above, for the whole file, the same way Department itself is.",
  "Department accepts the full AICTE-standard department name (e.g. \"Computer Science and Engineering\", not \"CSE\") or the short Code, as added on your college - a \"Branch\" column in your sheet is read the same way.",
  "Course is the programme (e.g. \"Bachelor of Technology\" or its short Code \"BTECH\") and is required - it must be a course the row's Department actually offers, or the row is skipped. It is separate from Department: put the branch in Department, not here.",
  "A single file may mix multiple departments and years",
  "Gender: Male, Female, Other. Scholarship / Hosteller / Physically Handicapped: Yes or No.",
  "If Yes (Handicapped) accepts H (Hearing), V (Visual) or O (Other).",
  "Caste: OC, EBC, EPC, BC, SC, ST or OTHER. Sub Caste (optional) is free text.",
  "JEE Rank and JEE % are optional - fill them in only for students admitted through JEE.",
  "Photo is not part of this import - use the Upload photos tab.",
];

type ParsedRow = Record<string, string>;
// Rows the server accepts per call (students/import-excel) and a sanity cap on one
// file - anything above SERVER_CHUNK_SIZE is sent as consecutive chunks.
const SERVER_CHUNK_SIZE = 500;
const MAX_ROWS_PER_FILE = 5000;

type ImportResult = {
  created: number;
  failed: { row: number; rollNumber: string; error: string }[];
  /** Logins created from the Password column, and the rows whose student was imported but whose login was not. */
  loginsCreated?: number;
  loginFailed?: { row: number; rollNumber: string; error: string }[];
};
// A skipped row plus its own original field values (snapshotted from `rows`
// before it's cleared on partial success - see handleImport) and the row's
// live status: "failed" until fixed and retried, then "fixed" (kept in the
// list, struck through, rather than vanishing) so the office can see what was
// recovered without losing count of the original failure list.
type FailedRow = { row: number; rollNumber: string; error: string; data: ParsedRow; status: "failed" | "fixed" };

// ─── Page ─────────────────────────────────────────────────────────────────────

// Moved here verbatim from college-office/students/import/page.tsx when that
// page gained a second mode ("Map Regd. Nos"). Only the declaration line
// changed - default export to a named one - so this flow, the one in daily use,
// is provably the same code.
export function AddStudentsImport() {
  const searchParams = useSearchParams();
  const sectionId = searchParams.get("sectionId") ?? "";
  const lockedSection = searchParams.get("section") ?? "";
  const lockedDepartment = searchParams.get("department") ?? "";
  const lockedYear = searchParams.get("year") ?? "";
  const isLocked = !!(sectionId && lockedSection && lockedDepartment && lockedYear);
  const backHref = "/college-office";

  // Course/Department/Academic Year (and Core Department, when it applies)
  // are picked once via a mandatory dropdown, for the whole file — never
  // typed per-row.
  const [pickValues, setPickValues] = useState<Record<string, string>>({ course: "", department: "", secondaryDepartment: "", year: "" });

  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [parseError, setParseError] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [failedRows, setFailedRows] = useState<FailedRow[]>([]);
  const [isBuildingTemplate, setIsBuildingTemplate] = useState(false);
  const [templateError, setTemplateError] = useState("");

  // Loaded once for the "fix this row" dialog below: pre-resolving a failed
  // row's raw Department/Course/Secondary Department text (which may be a
  // short code, or simply wrong) into real values before seeding the form,
  // and supplying RosterFormFields the same option lists the main Students
  // page's Add/Edit dialog already uses.
  const [departments, setDepartments] = useState<Department[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseNames, setCourseNames] = useState<string[]>([]);
  // Filled from the college's own courses once they load (fetchRosterFormMetadata) - no fixed 1-4.
  const [years, setYears] = useState<number[]>([]);

  // Core Department is only REQUIRED (not just offered) once the picked
  // Department actually feeds branches AND is a 1st-year landing under one -
  // same question isSecondaryDepartmentRequired answers for a single student
  // on the Add/Edit form, asked once here for the whole file. When it isn't
  // offered at all (an ordinary standalone department), there's nothing to
  // wait on.
  const secondaryDepartmentBranches = pickValues.department
    ? secondaryDepartmentOptions(departments, courses, pickValues.department, pickValues.course)
    : [];
  const secondaryDepartmentRequired = secondaryDepartmentBranches.length > 0
    && isSecondaryDepartmentRequired(departments, pickValues.department, pickValues.year);
  const dropdownComplete = !!(pickValues.course && pickValues.department && pickValues.year)
    && (!secondaryDepartmentRequired || !!pickValues.secondaryDepartment);
  const locked = isLocked || dropdownComplete;

  // Locked mode supplies Department/Year via the URL but has no Course
  // picker (Course stays a per-row column there); dropdown mode supplies
  // all three (plus Core Department, when it applies) via the picker above.
  const columns = isLocked ? LOCKED_TEMPLATE_COLUMNS : TEMPLATE_COLUMNS;

  useEffect(() => {
    Promise.all([
      fetchDepartments().then((r) => r.json() as Promise<{ departments?: Department[] }>).catch(() => ({ departments: [] })),
      fetch("/api/college/courses").then((r) => r.json() as Promise<{ courses?: Course[] }>).catch(() => ({ courses: [] })),
      fetch("/api/college/academic-years").then((r) => r.json() as Promise<{ academicYears?: AcademicYear[] }>).catch(() => ({ academicYears: [] })),
    ]).then(([deptsRes, coursesRes, yearsRes]) => {
      setDepartments(deptsRes.departments ?? []);
      const loadedCourses = coursesRes.courses ?? [];
      setCourses(loadedCourses);
      setCourseNames(
        Array.from(new Set(loadedCourses.map((c) => c.name?.trim()).filter(Boolean) as string[]))
          .sort((a, b) => a.localeCompare(b))
      );
      const configured = (yearsRes.academicYears ?? []).map((y) => y.yearNumber).filter(Boolean).sort((a, b) => a - b);
      // Cap at the longest real course duration - the college-wide Academic
      // Years list can carry more years than any course actually reaches
      // (e.g. a stray "5th Year" with no 5-year course behind it), which
      // would otherwise offer a Year no student in this fix dialog can ever
      // really have. Same cap as the Students page's own Year filter/form.
      setYears(selectableYears(configured, loadedCourses));
    }).catch(() => { /* non-critical - the fix dialog just falls back to fewer/no options */ });
  }, []);

  // The failed-row "fix and retry" dialog - null when closed. Reuses the same
  // form body (RosterFormFields) and create endpoint the main Students page's
  // Add dialog uses, so a corrected row is created identically to a manual add.
  const [fixTarget, setFixTarget] = useState<{ row: number; form: ParsedRow } | null>(null);
  const [fixSaving, setFixSaving] = useState(false);
  const [fixError, setFixError] = useState("");

  function setPickField(key: string, value: string) {
    setPickValues((prev) => ({ ...prev, [key]: value }));
    // Values already parsed against the old selection no longer apply.
    setRows([]);
    setResult(null);
    setFailedRows([]);
    setParseError("");
  }

  function openFix(f: FailedRow) {
    const form: ParsedRow = Object.fromEntries(EDITABLE_ROSTER_FIELDS.map((field) => [field.key, f.data[field.key] ?? ""]));
    // The row's own login password (not a roster field, so it is not in the list above).
    if (f.data.loginPassword) form.loginPassword = f.data.loginPassword;
    // Locked-mode imports carry no Department/Course/Year columns at all -
    // seed the fix form from whatever context supplied them, so the office
    // isn't asked to re-pick values it already gave once for the whole file.
    if (isLocked) { form.department = lockedDepartment; form.year = lockedYear; }
    else {
      form.department = pickValues.department; form.course = pickValues.course; form.year = pickValues.year;
      if (pickValues.secondaryDepartment) form.secondaryDepartment = pickValues.secondaryDepartment;
    }
    // Best-effort pre-resolve: a short code (or a genuinely wrong value)
    // won't match any real name, in which case the Select is simply left
    // blank for the office to pick correctly - same as a fresh Add.
    if (form.department) form.department = resolveDepartmentByNameOrCode(departments, form.department) ?? "";
    const departmentId = departments.find((d) => d.name === form.department)?.id ?? "";
    if (form.course) form.course = (departmentId && resolveCourseByNameOrCode(courses, departmentId, form.course)) || "";
    if (form.secondaryDepartment) form.secondaryDepartment = resolveDepartmentByNameOrCode(departments, form.secondaryDepartment) ?? "";
    setFixError("");
    setFixTarget({ row: f.row, form });
  }

  function setFixField(key: string, value: string) {
    setFixTarget((prev) => (prev ? { ...prev, form: { ...prev.form, [key]: value } } : prev));
  }

  async function handleFixSave() {
    if (!fixTarget) return;
    const form = fixTarget.form;
    if (!form.name?.trim()) { setFixError("Name is required"); return; }
    // This dialog saves through the single Add Student route, which (unlike the bulk import) still needs a Student Mobile No;
    // the Regd. No stays optional there.
    if (!form.mobileNo?.trim()) { setFixError("Student Mobile No is required to save a row from here - or correct the file and import it again"); return; }
    if (!form.course) { setFixError("Course is required"); return; }
    if (!form.department) { setFixError("Department is required"); return; }
    if (!form.year) { setFixError("Current year of Study is required"); return; }
    // 1st-year rows at a college that runs a shared first year must land
    // under a Basic Science (Freshman) department with a Core Department
    // named - same rule the main Students page's Add form checks and the
    // server enforces on submit.
    if (form.year === "1") {
      const freshmanNames = freshmanPickerDepartmentNames(departments as DepartmentWithId[]);
      if (!isValidYear1LandingDepartment(departments as DepartmentWithId[], freshmanNames, form.department)) {
        setFixError(`"${form.department}" is a real branch - set it as Core Department instead of Department for a 1st Year student`);
        return;
      }
      if (freshmanNames.has(form.department) && !form.secondaryDepartment) {
        setFixError("Core Department is required for 1st Year students");
        return;
      }
    }
    setFixSaving(true);
    setFixError("");
    try {
      const payload = rosterFormToPayload(form);
      // A row's own password (from the file) travels with the corrected row.
      const rowPassword = fixTarget.form.loginPassword?.trim() ? fixTarget.form.loginPassword : undefined;
      const res = await fetch("/api/college/students", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(rowPassword ? { ...payload, loginPassword: rowPassword } : payload),
      });
      const json = await res.json() as { id?: string; error?: string };
      if (!res.ok) { setFixError(json.error ?? "Unable to save"); return; }
      toast({ variant: "success", title: `${form.name.trim()} imported` });
      setFailedRows((prev) => prev.map((r) => (r.row === fixTarget.row ? { ...r, status: "fixed" as const } : r)));
      setFixTarget(null);
    } catch {
      setFixError("Network error - try again");
    } finally {
      setFixSaving(false);
    }
  }

  // A two-sheet .xlsx rather than a flat CSV, matching the Faculty importer:
  // sheet one is the template to fill in (headers + the per-column guidance
  // row), sheet two shows five completed rows, which is what the guidance can
  // only describe. Only sheet one is ever read back on upload (parseExcelFile
  // reads the first worksheet), so the samples can't be mistaken for real
  // records. ExcelJS is imported dynamically - it's a large dependency and
  // only matters once someone asks for the template.
  async function downloadTemplate() {
    setTemplateError("");
    setIsBuildingTemplate(true);
    try {
      const ExcelJS = (await import("exceljs")).default;
      const workbook = new ExcelJS.Workbook();
      const headers = columns.map((c) => c.label);
      const widths = headers.map((h) => ({ width: Math.min(Math.max(h.length + 2, 12), 40) }));

      const template = workbook.addWorksheet("Template");
      template.addRow(headers);
      template.addRow(columns.map((c) => c.sample));
      template.getRow(1).font = { bold: true };
      template.columns = widths;

      const samples = workbook.addWorksheet("Sample Data");
      samples.addRow(headers);
      for (const row of ROSTER_SAMPLE_ROWS) samples.addRow(columns.map((c) => row[c.key] ?? ""));
      samples.getRow(1).font = { bold: true };
      samples.columns = widths;

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "student_roster_template.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setTemplateError("Unable to build the Excel template. Try again.");
    } finally {
      setIsBuildingTemplate(false);
    }
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError("");
    setRows([]);
    setResult(null);
    setFailedRows([]);

    const name = file.name.toLowerCase();
    const isExcel = name.endsWith(".xlsx");
    if (name.endsWith(".xls")) {
      setParseError("Legacy .xls files aren't supported - re-save as .xlsx or .csv and try again.");
      e.target.value = "";
      return;
    }

    try {
      const parsed = isExcel ? await parseExcelFile(file) : parseCSV(await readFileAsText(file));
      if (parsed.length < 2) { setParseError("File must have a header row and at least one data row."); return; }

      const headers = parsed[0].map((h) => h.trim());
      // Tolerant of case, punctuation, spacing, and alternate wording (e.g. "DOB" for Date of Birth).
      // Also reads the college's own admission sheet - see importHeaders.ts.
      const { keyMap, unmatched } = resolveStudentImportHeaders(headers, columns);

      // Check header matching BEFORE counting data rows - if nothing in the
      // header row matched, every row maps to an empty object and would
      // otherwise surface as the misleading "no data rows" error instead of
      // pointing at the real problem (wrong/missing header row).
      const mappedCount = Object.keys(keyMap).length;
      if (mappedCount < 3) {
        setParseError(`Only ${mappedCount} column(s) matched. Make sure the header row is the first row, and its wording is close to the template.`);
        return;
      }
      if (unmatched.length > 0) {
        setParseError(`These column(s) don't match any template column, so nothing was imported: ${unmatched.map((h) => `"${h}"`).join(", ")}. Rename them to match the template or remove them, then re-upload.`);
        return;
      }

      const dataRows = parsed.slice(1).map((cells) => {
        const row: ParsedRow = {};
        cells.forEach((val, i) => {
          if (keyMap[i]) row[keyMap[i]] = val;
        });
        return normalizeStudentImportRow(row);
      }).filter((r) => Object.values(r).some((v) => v.trim())); // skip fully-blank rows

      if (dataRows.length === 0) { setParseError("No data rows found after the header - check that your data starts on the row right after the header, with no blank rows in between."); return; }
      // The server takes at most SERVER_CHUNK_SIZE rows per call; a bigger file is
      // sent in consecutive chunks by handleImport, so there is no 500-row limit
      // for the person importing - only a sanity cap on one file.
      if (dataRows.length > MAX_ROWS_PER_FILE) { setParseError(`Maximum ${MAX_ROWS_PER_FILE.toLocaleString()} rows allowed per file - split the file and import it in parts.`); return; }

      setRows(dataRows);
    } catch {
      setParseError(isExcel ? "Unable to parse the Excel file. Ensure it is a valid, uncorrupted .xlsx file." : "Unable to parse the file. Ensure it is a valid CSV.");
    } finally {
      e.target.value = "";
    }
  }

  async function handleImport() {
    if (rows.length === 0) return;
    setIsImporting(true);
    setResult(null);
    setFailedRows([]);
    setImportProgress(null);
    const records = rows.map((r) => ({
      ...r,
      ...(isLocked
        ? { section: lockedSection, department: lockedDepartment, year: Number(lockedYear) }
        : {
            department: pickValues.department, course: pickValues.course, year: Number(pickValues.year),
            ...(pickValues.secondaryDepartment ? { secondaryDepartment: pickValues.secondaryDepartment } : {}),
          }),
    }));

    // Sent in chunks the server accepts, one after another, with the results
    // merged. Row numbers the server reports are relative to its chunk, so each
    // is shifted back to the row's place in the file. A chunk that fails stops the
    // run; everything before it is already saved, and re-importing the file is
    // safe - rows that already exist are rejected as duplicates, not created twice.
    let created = 0;
    let loginsCreated = 0;
    const loginFailed: NonNullable<ImportResult["loginFailed"]> = [];
    const failed: ImportResult["failed"] = [];
    let stoppedAt: number | null = null;
    try {
      for (let start = 0; start < records.length; start += SERVER_CHUNK_SIZE) {
        const chunk = records.slice(start, start + SERVER_CHUNK_SIZE);
        setImportProgress({ done: start, total: records.length });
        const res = await fetch("/api/college/students/import-excel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ records: chunk }),
        });
        const json = await res.json().catch(() => ({})) as Partial<ImportResult> & { error?: string };
        if (!res.ok) {
          toast({ variant: "destructive", title: json.error ?? "Import failed" });
          stoppedAt = start;
          break;
        }
        created += json.created ?? 0;
        for (const f of json.failed ?? []) failed.push({ ...f, row: f.row + start });
        loginsCreated += json.loginsCreated ?? 0;
        for (const f of json.loginFailed ?? []) loginFailed.push({ ...f, row: f.row + start });
      }
    } catch {
      toast({ variant: "destructive", title: "Network error - import failed" });
      stoppedAt = stoppedAt ?? 0;
    } finally {
      setIsImporting(false);
      setImportProgress(null);
    }

    if (created === 0 && failed.length === 0 && stoppedAt === 0) return; // nothing happened
    setResult({ created, failed, loginsCreated, loginFailed });
    // Snapshot each failed row's own original values before `rows` is
    // cleared below (on any partial success) - the "fix and retry" dialog
    // needs them, and this is the only place they still exist.
    setFailedRows(failed.map((f) => ({ ...f, data: rows[f.row - 2] ?? {}, status: "failed" as const })));
    if (stoppedAt !== null && stoppedAt > 0) {
      toast({
        variant: "destructive",
        title: `Stopped after ${stoppedAt} of ${records.length} rows`,
        description: `${created} students were imported. Fix the problem and import the file again - rows already saved are skipped as duplicates.`,
      });
    }
    if (created > 0 && stoppedAt === null) {
      toast({ variant: "success", title: `${created} students imported` });
      setRows([]);
    }
  }

  const requiredKeys = columns.filter((c) => c.required).map((c) => c.key);
  // A row needs a Regd. No OR a Student Mobile No (either is enough).
  const rowNeedsRollOrMobile = (r: Record<string, string | undefined>) => !r.rollNumber?.trim() && !r.mobileNo?.trim();
  const rowIsIncomplete = (r: Record<string, string | undefined>) => requiredKeys.some((k) => !r[k]?.trim()) || rowNeedsRollOrMobile(r);
  const missingRequired = rows.length > 0
    ? rows.some((r) => rowIsIncomplete(r))
    : false;

  // Step numbering shifts by one whenever the dropdown picker card (step 1)
  // is showing - i.e. whenever the section context isn't already known.
  const templateStep = isLocked ? 1 : 2;
  const uploadStep = templateStep + 1;
  const previewStep = uploadStep + 1;
  const importStep = previewStep + 1;

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="Import Students"
        description={isLocked
          ? `Bulk upload students directly into Section ${lockedSection} - from a CSV/Excel file`
          : "Select Course, Department & Current year of Study below, then upload the student roster"}
        actions={
          <Button variant="outline" asChild>
            <Link href={backHref}><ArrowLeft className="h-4 w-4 mr-1" />Back to Dashboard</Link>
          </Button>
        }
      />

      {!isLocked && (
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-bold">1</span>Select Course, Department and Current Year of Study</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Course, Department and Current year of Study are required for the whole file — set them once here instead of typing them per row. Every student in this import will belong to these values.
              {secondaryDepartmentBranches.length > 0 && " Since this Department cross-lists to real branches, pick Core Department too - same as adding one student by hand."}
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {STEP1_FIELDS.map((field) => (
                <FieldInput
                  key={field.key}
                  field={field}
                  values={pickValues}
                  onChange={setPickField}
                  departments={departments.filter((d) => d.isActive)}
                  courseNames={courseNames}
                  courses={courses}
                  years={years}
                />
              ))}
            </div>
            {!dropdownComplete && (
              <p className="text-xs text-amber-700">
                {secondaryDepartmentRequired && !pickValues.secondaryDepartment
                  ? "Select Course, Department, Core Department and Current year of Study to continue."
                  : "Select Course, Department and Current year of Study to continue."}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {locked && (
      <>
      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-bold">{templateStep}</span>Download Template</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">Download the template, enter the student roster and upload it below.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-muted-foreground bg-muted/40 rounded-lg p-3">
            {HINTS.filter((h) => !locked || (!h.startsWith("Department accepts") && !h.startsWith("Course is the programme") && !h.startsWith("A single file"))).map((h) => (
              <p key={h} className="flex items-start gap-1"><span className="text-primary mt-0.5">•</span>{h}</p>
            ))}
          </div>
          <Button onClick={downloadTemplate} loading={isBuildingTemplate} className="gap-2">
            <Download className="h-4 w-4" />Download Template (Excel)
          </Button>
          {templateError && <p className="text-sm text-destructive">{templateError}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-bold">{uploadStep}</span>Upload Filled File</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <input ref={fileRef} type="file" accept=".csv,.xlsx" className="hidden" onChange={(e) => void handleFile(e)} />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="w-full border-2 border-dashed border-border rounded-lg p-8 flex flex-col items-center gap-3 hover:border-primary hover:bg-primary/5 transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="h-10 w-10 text-muted-foreground" />
            <div className="text-center">
              <p className="font-medium text-sm">Click to select a CSV or Excel file</p>
              <p className="text-xs text-muted-foreground mt-1">CSV and XLSX files are supported. Column headings are matched flexibly (for example, &quot;DOB&quot; for Date of Birth).</p>
            </div>
          </button>
          {parseError && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              {parseError}
            </div>
          )}
          {rows.length > 0 && (
            <p className="text-sm text-green-700 flex items-center gap-1">
              <CheckCircle2 className="h-4 w-4" />{rows.length} row{rows.length !== 1 ? "s" : ""} parsed
            </p>
          )}
        </CardContent>
      </Card>
      </>
      )}

      {rows.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-bold">{previewStep}</span>
                Preview ({rows.length} records)
              </CardTitle>
              {missingRequired && (
                <Badge variant="destructive" className="text-xs">Missing required fields</Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b bg-muted/40">
                    <th className="text-left p-2 font-medium text-muted-foreground w-8">#</th>
                    {columns.filter((c) => rows.some((r) => r[c.key])).map((c) => (
                      <th key={c.key} className="text-left p-2 font-medium text-muted-foreground whitespace-nowrap">
                        {c.label}{c.required && <span className="text-red-500 ml-0.5">*</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 20).map((row, i) => {
                    const missing = rowIsIncomplete(row);
                    const needsRollOrMobile = rowNeedsRollOrMobile(row);
                    return (
                      <tr key={i} className={`border-b ${missing ? "bg-red-50" : i % 2 === 0 ? "" : "bg-muted/20"}`}>
                        <td className="p-2 text-muted-foreground">{i + 2}</td>
                        {columns.filter((c) => rows.some((r) => r[c.key])).map((c) => (
                          <td key={c.key} className={`p-2 whitespace-nowrap ${(c.required || (needsRollOrMobile && EITHER_KEYS.has(c.key))) && !row[c.key]?.trim() ? "text-red-600 font-medium" : ""}`}>
                            {row[c.key]
                              ? (c.key === "loginPassword" ? "••••••••" : row[c.key])
                              : <span className="text-muted-foreground/40">-</span>}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {rows.length > 20 && (
                <p className="text-xs text-muted-foreground p-3 border-t">
                  Showing first 20 of {rows.length} rows. All rows will be imported.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {rows.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-bold">{importStep}</span>Import</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {missingRequired && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                Some rows have missing required fields (highlighted in red above; every row needs a Name and a Regd. No or a Student Mobile No). Those rows will be skipped during import.
              </div>
            )}
            {isImporting && <ImportProgress total={importProgress?.total ?? rows.length} done={importProgress?.done} />}
            <div className="flex gap-3">
              <Button onClick={() => void handleImport()} loading={isImporting} disabled={isImporting}>
                <Upload className="h-4 w-4 mr-2" />
                Import {rows.length} Record{rows.length !== 1 ? "s" : ""}
              </Button>
              <Button variant="outline" onClick={() => { setRows([]); setResult(null); }}>
                Clear
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {result && (() => {
        const stillFailed = failedRows.filter((f) => f.status === "failed");
        const fixed = failedRows.filter((f) => f.status === "fixed");
        return (
          <Card className={result.created > 0 || fixed.length > 0 ? "border-green-200" : "border-red-200"}>
            <CardContent className="p-5 space-y-4">
              <div className="flex items-center gap-3">
                {result.created > 0
                  ? <CheckCircle2 className="h-6 w-6 text-green-600 shrink-0" />
                  : <XCircle className="h-6 w-6 text-red-600 shrink-0" />
                }
                <div>
                  <p className="font-semibold">{result.created} record{result.created !== 1 ? "s" : ""} imported.</p>
                  {failedRows.length > 0 && (
                    <p className="text-sm text-muted-foreground">
                      {stillFailed.length} row{stillFailed.length !== 1 ? "s" : ""} skipped
                      {fixed.length > 0 ? ` · ${fixed.length} fixed just now` : ""}
                    </p>
                  )}
                </div>
              </div>
              {(result.loginsCreated ?? 0) > 0 && (
                <p className="text-sm text-muted-foreground">{result.loginsCreated} login{result.loginsCreated !== 1 ? "s" : ""} created from the password column</p>
              )}
              {(result.loginFailed?.length ?? 0) > 0 && (
                <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <p className="text-xs font-medium text-amber-900">
                    {result.loginFailed?.length} student{result.loginFailed?.length !== 1 ? "s were" : " was"} imported but the login was not created - use Create login on the Students list
                  </p>
                  <ul className="max-h-40 list-disc space-y-0.5 overflow-y-auto pl-4 text-xs text-amber-900">
                    {result.loginFailed?.map((f) => <li key={f.row}>Row {f.row} · {f.rollNumber}: {f.error}</li>)}
                  </ul>
                </div>
              )}
              {failedRows.length > 0 && (
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Skipped rows</p>
                    <FailedRowsDownload failed={stillFailed} columns={COLUMNS} filename="failed-students" />
                  </div>
                  <p className="text-xs text-muted-foreground">To upload the downloaded file again, delete its Row and Reason columns first.</p>
                  <p className="text-xs text-muted-foreground">
                    Click <Pencil className="h-3 w-3 inline" /> on a row to correct it and import it on its own, without re-uploading the file.
                  </p>
                  <div className="rounded-lg border divide-y max-h-64 overflow-y-auto">
                    {failedRows.map((f) => (
                      <div key={f.row} className={`flex items-center justify-between gap-2 px-3 py-2 text-sm ${f.status === "fixed" ? "opacity-50" : ""}`}>
                        <div className="min-w-0">
                          <span className="text-muted-foreground">Row {f.row} · {f.data.name || f.rollNumber}</span>
                          {f.status === "fixed" ? (
                            <span className="ml-2 text-green-600 text-xs">Fixed and imported</span>
                          ) : (
                            <span className="block text-red-600 text-xs">{f.error}</span>
                          )}
                        </div>
                        {f.status === "failed" && (
                          <button
                            onClick={() => openFix(f)}
                            className="p-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors shrink-0"
                            title="Edit and retry this row"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {(result.created > 0 || fixed.length > 0) && (
                <Button asChild variant="outline" size="sm">
                  <Link href={backHref}>Back to Dashboard</Link>
                </Button>
              )}
            </CardContent>
          </Card>
        );
      })()}

      <Dialog open={!!fixTarget} onOpenChange={(o) => !o && setFixTarget(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Fix Row {fixTarget?.row}</DialogTitle>
            <DialogDescription>Correct the fields that failed and save. Only this student is imported, in the same way as adding one manually.</DialogDescription>
          </DialogHeader>

          {fixTarget && (
            <RosterFormFields
              values={fixTarget.form}
              onChange={setFixField}
              departments={departments.filter((d) => d.isActive)}
              courseNames={courseNames}
              courses={courses}
              years={years}
            />
          )}

          {fixError && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              {fixError}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setFixTarget(null)}>Cancel</Button>
            <Button onClick={() => void handleFixSave()} loading={fixSaving}>Save &amp; Import</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
