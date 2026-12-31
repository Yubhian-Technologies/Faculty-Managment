"use client";

import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { ImportFixField } from "@/components/import/ImportFixField";
import { toast } from "@/hooks/useToast";
import { useAuthStore } from "@/store/authStore";
import { parseCSV, matchHeaders, getUnmatchedHeaders, parseExcelFile, readFileAsText } from "@/lib/utils/csv";
import type { DesignationCatalogItem, HonorificCatalogItem } from "@/types";
import { EMPLOYEE_CATEGORY_LABELS } from "@/types";
import { matchOption } from "@/lib/import/fieldConstraints";
import { getFacultyImportColumns, getFacultyImportHints, getFacultyImportSampleRows } from "@/lib/faculty/csvColumns";
import { useMyDepartments } from "@/hooks/useMyDepartments";
import { UNIVERSITY_ADMINISTRATION } from "@/lib/departments/universityAdministration";
import { facultyDepartmentOptions, isFacultyDestination, type FacultyDepartmentLike } from "@/lib/departments/facultyDepartmentOptions";
import { Download, Upload, CheckCircle2, XCircle, FileSpreadsheet, ArrowLeft, AlertTriangle, Pencil } from "lucide-react";
import { FailedRowsDownload } from "@/components/shared/FailedRowsDownload";
import { ImportProgress } from "@/components/import/ImportProgress";

type ParsedRow = Record<string, string>;
type ImportResult = {
  created: number;
  failed: { row: number; employeeId: string; error: string }[];
  warnings: { row: number; employeeId: string; warning: string }[];
};
// A skipped row plus its own original field values (snapshotted from `rows`
// before it's cleared on partial success - see handleImport) and the row's
// live status: "failed" until fixed and retried, then "fixed" (kept in the
// list, struck through, rather than vanishing) - same pattern as the student
// roster importer's own fix-and-retry flow (college-office/students/import).
type FailedRow = { row: number; employeeId: string; error: string; data: ParsedRow; status: "failed" | "fixed" };

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function FacultyImportPage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [designationOptions, setDesignationOptions] = useState<string[]>([]);
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/college/designations?category=FACULTY");
        const data = await res.json() as { items?: DesignationCatalogItem[] };
        setDesignationOptions((data.items ?? []).filter((d) => d.isActive).map((d) => d.name));
      } catch {
        // Non-fatal - the Fix dialog's Designation field just stays empty.
      }
    })();
  }, []);
  const [honorificOptions, setHonorificOptions] = useState<string[]>([]);
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/college/honorifics");
        const data = await res.json() as { items?: HonorificCatalogItem[] };
        setHonorificOptions((data.items ?? []).filter((h) => h.isActive).map((h) => h.name));
      } catch {
        // Non-fatal - the Fix dialog's Honorific field just stays empty.
      }
    })();
  }, []);
  const COLUMNS = useMemo(() => getFacultyImportColumns(designationOptions, honorificOptions), [designationOptions, honorificOptions]);
  const HINTS = useMemo(() => getFacultyImportHints(designationOptions, honorificOptions), [designationOptions, honorificOptions]);
  const IMPORT_SAMPLE_ROWS = useMemo(() => getFacultyImportSampleRows(designationOptions, honorificOptions), [designationOptions, honorificOptions]);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [parseError, setParseError] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [isBuildingTemplate, setIsBuildingTemplate] = useState(false);
  const [templateError, setTemplateError] = useState("");
  const [failedRows, setFailedRows] = useState<FailedRow[]>([]);
  const user = useAuthStore((s) => s.user);
  const isHod = user?.role === "HOD";
  // Also reached from Principal/Vice Principal's own Faculty page (same
  // route tree re-exported at principal/faculty/import) - the two links back
  // to the Faculty list below need to point at whichever section got here.
  const facultyBasePath = isHod ? "/hod/faculty" : user?.role === "COLLEGE_OFFICE" ? "/college-office/faculty" : "/principal/faculty";
  const ownDepartments = useMyDepartments();
  // Every department this account may import faculty into - an HOD's own
  // department(s) plus true sub-departments (facultyDepartmentOptions), or
  // any department in the college for Principal/Vice Principal/Super Admin.
  // Shown so the uploader knows which codes to type into each row's own
  // "Dept Code" column - one file can now cover more than one of these at
  // once instead of the whole batch landing in a single department picked
  // up front.
  const [allDepartments, setAllDepartments] = useState<(FacultyDepartmentLike & { isActive?: boolean })[]>([]);
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetchDepartments();
        const data = await res.json() as { departments?: typeof allDepartments };
        setAllDepartments((data.departments ?? []).filter((d) => d.isActive !== false));
      } catch {
        // Non-fatal - the info panel just stays empty and the API still enforces this.
      }
    })();
  }, []);
  const importableDepartments = isHod
    ? facultyDepartmentOptions(allDepartments, ownDepartments)
    : [...allDepartments
        .filter((d) => isFacultyDestination(d, allDepartments))
        .map((d) => ({ id: d.id, name: d.name, code: d.code })), UNIVERSITY_ADMINISTRATION];
  const departmentCodeOptions = importableDepartments.map((d) => d.code);

  // A two-sheet .xlsx rather than a flat CSV, matching the Supporting Staff
  // importer: sheet one is the template to fill in (headers + the per-column
  // guidance row), sheet two shows five completed rows, which is what the
  // guidance can only describe. Only sheet one is ever read back on upload
  // (see /api/college/parse-excel, which takes worksheets[0]), so the samples
  // can't be mistaken for real records.
  //
  // ExcelJS is imported dynamically - it is a large dependency and only matters
  // once someone asks for the template, so it stays out of the initial bundle.
  async function downloadTemplate() {
    setTemplateError("");
    setIsBuildingTemplate(true);
    try {
      const ExcelJS = (await import("exceljs")).default;
      const workbook = new ExcelJS.Workbook();
      const headers = COLUMNS.map((c) => c.label);
      // Roomy enough to read the longer headers without hand-resizing, since
      // the header text is what tells the author what each column wants.
      const widths = headers.map((h) => ({ width: Math.min(Math.max(h.length + 2, 12), 40) }));

      const template = workbook.addWorksheet("Template");
      template.addRow(headers);
      template.addRow(COLUMNS.map((c) => c.sample));
      template.getRow(1).font = { bold: true };
      template.columns = widths;

      const samples = workbook.addWorksheet("Sample Data");
      samples.addRow(headers);
      for (const row of IMPORT_SAMPLE_ROWS) samples.addRow(COLUMNS.map((c) => row[c.key] ?? ""));
      samples.getRow(1).font = { bold: true };
      samples.columns = widths;

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "faculty_import_template.xlsx";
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
      // Map header labels to column keys - tolerant of case, punctuation, spacing,
      // and common alternate wording (e.g. "DOJ" for "Joining Date").
      const keyMap = matchHeaders(headers, COLUMNS);

      // Check header matching BEFORE counting data rows - if nothing in the
      // header row matched, every row maps to an empty object and would
      // otherwise surface as the misleading "no data rows" error instead of
      // pointing at the real problem (wrong/missing header row).
      const mappedCount = Object.keys(keyMap).length;
      if (mappedCount === 0) {
        setParseError("None of the columns in this file matched the template. Make sure the header row is the first row, and its wording is close to the template (e.g. \"Employee ID\", \"DOJ\").");
        return;
      }
      if (!Object.values(keyMap).includes("employeeId") && !Object.values(keyMap).includes("legalName")) {
        setParseError("Unable to find an \"Employee ID\" or \"Full Name (as per SSC)\" column. Check your file's header row against the template.");
        return;
      }
      // Every header must map to a known template column - a column that
      // doesn't match is far more likely a typo/wrong wording than data the
      // uploader intended to drop, so reject the whole file and say exactly
      // which column(s) are the problem instead of silently importing
      // without them.
      const unmatched = getUnmatchedHeaders(headers, keyMap);
      if (unmatched.length > 0) {
        setParseError(`These column(s) don't match any template column, so nothing was imported: ${unmatched.map((h) => `"${h}"`).join(", ")}. Rename them to match the template (see the hints above) or remove them, then re-upload.`);
        return;
      }

      const dataRows = parsed.slice(1).map((cells) => {
        const row: ParsedRow = {};
        cells.forEach((val, i) => {
          if (keyMap[i]) row[keyMap[i]] = val;
        });
        return row;
      }).filter((r) => Object.values(r).some((v) => v.trim())); // skip fully-blank rows

      if (dataRows.length === 0) { setParseError("No data rows found after the header - check that your data starts on the row right after the header, with no blank rows in between."); return; }
      if (dataRows.length > 500) { setParseError("Maximum 500 rows allowed per import."); return; }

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
    try {
      const res = await fetch("/api/college/faculty/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ records: rows }),
      });
      const json = await res.json() as ImportResult & { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: json.error ?? "Import failed" }); return; }
      setResult(json);
      // Snapshot each failed row's own original values before `rows` is
      // cleared below (on any partial success) - the "fix and retry" dialog
      // needs them, and this is the only place they still exist.
      setFailedRows(json.failed.map((f) => ({ ...f, data: rows[f.row - 2] ?? {}, status: "failed" as const })));
      if (json.created > 0) {
        toast({ variant: "success", title: `${json.created} faculty imported` });
        setRows([]);
      }
    } catch {
      toast({ variant: "destructive", title: "Network error - import failed" });
    } finally {
      setIsImporting(false);
    }
  }

  // ── Failed-row "fix and retry" dialog - reuses this SAME bulk import
  // endpoint with a single-row `records` array, rather than the single
  // "Add Faculty" endpoint (POST /api/college/faculty), since that one
  // always requires a password and mints a brand new login - this endpoint
  // already has the right semantics for one row of CSV-shaped data (optional
  // password, designation/employment-type text mapping, lenient date
  // parsing), so re-running the corrected row through it is both simpler and
  // guaranteed consistent with why the row failed the first time. ─────────
  const [fixTarget, setFixTarget] = useState<{ row: number; form: ParsedRow } | null>(null);
  const [fixSaving, setFixSaving] = useState(false);
  const [fixError, setFixError] = useState("");

  function openFix(f: FailedRow) {
    setFixError("");
    setFixTarget({ row: f.row, form: { ...f.data } });
  }

  function setFixField(key: string, value: string) {
    setFixTarget((prev) => (prev ? { ...prev, form: { ...prev.form, [key]: value } } : prev));
  }

  async function handleFixSave() {
    if (!fixTarget) return;
    setFixSaving(true);
    setFixError("");
    try {
      const res = await fetch("/api/college/faculty/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ records: [fixTarget.form] }),
      });
      const json = await res.json() as ImportResult & { error?: string };
      if (!res.ok) { setFixError(json.error ?? "Unable to save"); return; }
      if (json.created >= 1) {
        toast({ variant: "success", title: `${fixTarget.form.legalName || "Faculty member"} imported` });
        setFailedRows((prev) => prev.map((r) => (r.row === fixTarget.row ? { ...r, status: "fixed" as const } : r)));
        setFixTarget(null);
        return;
      }
      // Still failed (or only produced a warning, no created row) - surface
      // the specific reason and let them keep correcting in place.
      setFixError(json.failed?.[0]?.error ?? "Unable to save - check the fields and try again");
    } catch {
      setFixError("Network error - try again");
    } finally {
      setFixSaving(false);
    }
  }

  const requiredKeys = COLUMNS.filter((c) => c.required).map((c) => c.key);
  // A filled Employee Category cell that names none of the allowed values -
  // flagged in the preview so it's visible before the import rejects the row.
  const categoryOptions = Object.values(EMPLOYEE_CATEGORY_LABELS);
  const invalidCategory = (r: ParsedRow) => !!r.employeeCategory?.trim() && !matchOption(r.employeeCategory, categoryOptions);
  const missingRequired = rows.length > 0
    ? rows.some((r) => requiredKeys.some((k) => !r[k]?.trim()))
    : false;
  const invalidCategoryCount = rows.filter(invalidCategory).length;

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="Import Faculty"
        description="Upload faculty records in bulk from a CSV file."
        actions={
          <Button variant="outline" asChild>
            <Link href={facultyBasePath}><ArrowLeft className="h-4 w-4 mr-1" />Back to Faculty</Link>
          </Button>
        }
      />

      {importableDepartments.length > 0 && (
        <Card>
          <CardContent className="pt-6 space-y-2">
            <Label>Department Code column: departments you can import into</Label>
            <div className="flex flex-wrap gap-2">
              {importableDepartments.map((d) => (
                <Badge key={d.id} variant="secondary" className="font-mono">{d.code}</Badge>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Enter one of these codes in <strong>every</strong> row&rsquo;s Dept Code column - a single file can cover more than one department at once, and a blank cell is rejected rather than guessed.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Step 1: Download Template */}
      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-semibold">1</span>Download Template</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Download the CSV template, fill in your faculty data, and upload it below. All date fields must be in <strong>DD-MM-YYYY</strong> format.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-muted-foreground bg-muted/40 rounded-lg p-3">
            {HINTS.map((h) => <p key={h} className="flex items-start gap-1"><span className="text-primary mt-0.5">•</span>{h}</p>)}
          </div>
          <Button onClick={downloadTemplate} loading={isBuildingTemplate} className="gap-2">
            <Download className="h-4 w-4" />Download Template (Excel)
          </Button>
          {templateError && <p className="text-sm text-destructive">{templateError}</p>}
        </CardContent>
      </Card>

      {/* Step 2: Upload CSV */}
      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-semibold">2</span>Upload Filled CSV</CardTitle></CardHeader>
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
              <p className="text-xs text-muted-foreground mt-1">CSV and XLSX files are supported. Column headings are matched flexibly (for example, &quot;DOJ&quot; for Date of Joining).</p>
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

      {/* Step 3: Preview */}
      {rows.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-semibold">3</span>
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
                    {COLUMNS.filter((c) => rows.some((r) => r[c.key])).map((c) => (
                      <th key={c.key} className="text-left p-2 font-medium text-muted-foreground whitespace-nowrap">
                        {c.label}{c.required && <span className="text-red-500 ml-0.5">*</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 20).map((row, i) => {
                    const missing = requiredKeys.some((k) => !row[k]?.trim()) || invalidCategory(row);
                    return (
                      <tr key={i} className={`border-b ${missing ? "bg-red-50" : i % 2 === 0 ? "" : "bg-muted/20"}`}>
                        <td className="p-2 text-muted-foreground">{i + 2}</td>
                        {COLUMNS.filter((c) => rows.some((r) => r[c.key])).map((c) => (
                          <td key={c.key} title={c.key === "employeeCategory" && invalidCategory(row) ? `Must be one of ${categoryOptions.join(", ")}` : undefined} className={`p-2 whitespace-nowrap ${(c.required && !row[c.key]?.trim()) || (c.key === "employeeCategory" && invalidCategory(row)) ? "text-red-600 font-medium" : ""}`}>
                            {row[c.key]
                              ? (c.key === "password" ? "•".repeat(Math.min(row[c.key].length, 10)) : row[c.key])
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

      {/* Step 4: Import */}
      {rows.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-semibold">4</span>Import</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {invalidCategoryCount > 0 && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                {invalidCategoryCount} row{invalidCategoryCount !== 1 ? "s have" : " has"} an Employee Category that isn&apos;t one of {categoryOptions.join(", ")} (shown in red above). Those rows will be skipped during import.
              </div>
            )}
            {missingRequired && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                Some rows have missing required fields (highlighted in red above). Those rows will be skipped during import.
              </div>
            )}
            {isImporting && <ImportProgress total={rows.length} />}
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

      {/* Result */}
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
                  {result.warnings.length > 0 && (
                    <p className="text-sm text-amber-700">{result.warnings.length} note{result.warnings.length !== 1 ? "s" : ""} on imported rows</p>
                  )}
                </div>
              </div>
              {failedRows.length > 0 && (
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Skipped rows</p>
                    <FailedRowsDownload failed={stillFailed} columns={COLUMNS} filename="failed-faculty" />
                  </div>
                  <p className="text-xs text-muted-foreground">To upload the downloaded file again, delete its Row and Reason columns first.</p>
                  <p className="text-xs text-muted-foreground">
                    Click <Pencil className="h-3 w-3 inline" /> on a row to correct it and import it on its own, without re-uploading the file.
                  </p>
                  <div className="rounded-lg border divide-y max-h-64 overflow-y-auto">
                    {failedRows.map((f) => (
                      <div key={f.row} className={`flex items-center justify-between gap-2 px-3 py-2 text-sm ${f.status === "fixed" ? "opacity-50" : ""}`}>
                        <div className="min-w-0">
                          <span className="text-muted-foreground">Row {f.row} · {f.data.legalName || f.employeeId}</span>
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
              {result.warnings.length > 0 && (
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Imported, with notes.</p>
                  <div className="rounded-lg border divide-y max-h-48 overflow-y-auto">
                    {result.warnings.map((w, i) => (
                      <div key={i} className="flex items-center justify-between px-3 py-2 text-sm">
                        <span className="text-muted-foreground">Row {w.row} · {w.employeeId}</span>
                        <span className="text-amber-700 text-xs">{w.warning}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {(result.created > 0 || fixed.length > 0) && (
                <Button asChild variant="outline" size="sm">
                  <Link href={facultyBasePath}>View Faculty List</Link>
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
            <DialogDescription>Correct the fields that failed and save. Only this faculty member is imported, using the same rules as the rest of the file.</DialogDescription>
          </DialogHeader>

          {fixTarget && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {COLUMNS.map((c) => (
                <ImportFixField
                  key={c.key}
                  fieldKey={c.key}
                  label={c.label}
                  required={c.required}
                  value={fixTarget.form[c.key] ?? ""}
                  placeholder={c.sample || undefined}
                  onChange={(v) => setFixField(c.key, v)}
                  designationOptions={designationOptions}
                  honorificOptions={honorificOptions}
                  departmentCodeOptions={departmentCodeOptions}
                />
              ))}
            </div>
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
