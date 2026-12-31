"use client";

import { importInChunks } from "@/lib/import/chunkedImport";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { ImportFixField } from "@/components/import/ImportFixField";
import { toast } from "@/hooks/useToast";
import { parseCSV, matchHeaders, getUnmatchedHeaders, parseExcelFile, readFileAsText } from "@/lib/utils/csv";
import { getSupportingStaffColumns, getSupportingStaffHints, getSupportingStaffSampleRows } from "@/lib/supportingStaff/csvColumns";
import { useActiveDepartments } from "@/hooks/useActiveDepartments";
import { allOfficeUnits } from "@/lib/attendance/officeUnits";
import { Download, Upload, CheckCircle2, XCircle, FileSpreadsheet, ArrowLeft, AlertTriangle, Pencil } from "lucide-react";
import { FailedRowsDownload } from "@/components/shared/FailedRowsDownload";
import { ImportProgress } from "@/components/import/ImportProgress";
import type { DesignationCatalogItem } from "@/types";

type ParsedRow = Record<string, string>;
type ImportResult = {
  created: number;
  failed: { row: number; employeeId: string; error: string }[];
  warnings: { row: number; employeeId: string; warning: string }[];
};
// A skipped row plus its own original field values (snapshotted from `rows`
// before it's cleared on partial success - see handleImport) and the row's
// live status: "failed" until fixed and retried, then "fixed" (kept in the
// list, struck through, rather than vanishing) - same pattern as the Faculty
// importer's fix-and-retry flow (hod/faculty/import).
type FailedRow = { row: number; employeeId: string; error: string; data: ParsedRow; status: "failed" | "fixed" };

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function CollegeOfficeNonTechnicalStaffImportPage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [designationOptions, setDesignationOptions] = useState<string[]>([]);
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/college/designations?category=NON_TECHNICAL");
        const data = await res.json() as { items?: DesignationCatalogItem[] };
        setDesignationOptions((data.items ?? []).filter((d) => d.isActive).map((d) => d.name));
      } catch {
        // Non-fatal - the Fix dialog's Designation field just stays empty.
      }
    })();
  }, []);
  const COLUMNS = useMemo(() => getSupportingStaffColumns("non-technical", designationOptions), [designationOptions]);
  const HINTS = useMemo(() => getSupportingStaffHints("non-technical", designationOptions), [designationOptions]);
  const SAMPLE_ROWS = useMemo(() => getSupportingStaffSampleRows(designationOptions), [designationOptions]);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [parseError, setParseError] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [failedRows, setFailedRows] = useState<FailedRow[]>([]);
  const [isBuildingTemplate, setIsBuildingTemplate] = useState(false);
  const [templateError, setTemplateError] = useState("");
  // For the Fix Row dialog's Department picker only - mirrors the manual
  // "Add Staff" form's own Department Select (college-office/non-technical-
  // staff/new/page.tsx), which is the only one of the three Add forms that
  // has one (Faculty has no Department column; HOD's Supporting Staff
  // defaults it automatically with no picker).
  const activeDepartments = useActiveDepartments();
  const departmentNames = useMemo(() => activeDepartments.map((dep) => dep.name), [activeDepartments]);
  // Office units (Exam Cell, College Office, Library ... plus the college's own) can be written in the same column.
  const [officeUnits, setOfficeUnits] = useState<string[]>(allOfficeUnits([]));
  useEffect(() => {
    let live = true;
    fetch("/api/college/settings/office-units")
      .then((r) => (r.ok ? (r.json() as Promise<{ units?: string[] }>) : null))
      .then((d) => { if (live && d) setOfficeUnits(allOfficeUnits(d.units ?? [])); })
      .catch(() => { /* the built-in units stay listed */ });
    return () => { live = false; };
  }, []);
  const departmentCodes = useMemo(
    () => [...officeUnits, ...activeDepartments.map((dep) => dep.code).filter((c): c is string => !!c)],
    [activeDepartments, officeUnits],
  );

  // A two-sheet .xlsx rather than a flat CSV: sheet one is the template to fill
  // in (headers + the per-column guidance row), sheet two shows five completed
  // rows, which is what the guidance can only describe. Only sheet one is ever
  // read back on upload (see /api/college/parse-excel, which takes
  // worksheets[0]), so the samples can't be mistaken for real records.
  //
  // ExcelJS is imported dynamically - it is a large dependency and only matters
  // once someone asks for the template, so it stays out of the page's initial
  // bundle.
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
      for (const row of SAMPLE_ROWS) samples.addRow(COLUMNS.map((c) => row[c.key] ?? ""));
      samples.getRow(1).font = { bold: true };
      samples.columns = widths;

      // What can go in the Dept Code column: an academic department's short code, or an office unit's name.
      const lists = workbook.addWorksheet("Departments and Units");
      lists.addRow(["Write in Dept Code", "Name", "Kind"]);
      for (const dep of activeDepartments) lists.addRow([dep.code ?? dep.name, dep.name, "Department"]);
      for (const unit of officeUnits) lists.addRow([unit, unit, "Office unit"]);
      lists.getRow(1).font = { bold: true };
      lists.columns = [{ width: 24 }, { width: 40 }, { width: 14 }];

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "non_technical_staff_import_template.xlsx";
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
      setParseError("Unable to read .xls files. Save the file as .xlsx or .csv and upload it again.");
      e.target.value = "";
      return;
    }

    try {
      const parsed = isExcel ? await parseExcelFile(file) : parseCSV(await readFileAsText(file));
      if (parsed.length < 2) { setParseError("File must have a header row and at least one data row."); return; }

      const headers = parsed[0].map((h) => h.trim());
      const keyMap = matchHeaders(headers, COLUMNS);

      const mappedCount = Object.keys(keyMap).length;
      if (mappedCount === 0) {
        setParseError("None of the columns in this file matched the template. Make sure the header row is the first row, and its wording is close to the template (e.g. \"Employee ID\", \"DOJ\").");
        return;
      }
      if (!Object.values(keyMap).includes("employeeId") && !Object.values(keyMap).includes("name")) {
        setParseError("Unable to find an \"Employee ID\" or \"Name\" column. Check your file's header row against the template.");
        return;
      }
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
      }).filter((r) => Object.values(r).some((v) => v.trim()));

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
      // Sent in chunks of 500 (the server's cap) with the results merged; row numbers are shifted back
      // to the row's place in the file. A failing chunk stops the run - earlier chunks are saved, and
      // re-importing is safe because existing employee IDs are rejected as duplicates.
      const { merged, stoppedAt, error } = await importInChunks<ImportResult>("/api/college/supporting-staff/import", rows, {
        onProgress: (done, total) => setImportProgress({ done, total }),
      });
      if (stoppedAt === 0) { toast({ variant: "destructive", title: error ?? "Unable to import the staff." }); return; }
      const json: ImportResult = { created: merged.created ?? 0, failed: merged.failed ?? [], warnings: merged.warnings ?? [] };
      setResult(json);
      if (stoppedAt !== null) {
        toast({ variant: "destructive", title: `Stopped after ${stoppedAt} of ${rows.length} rows`, description: `${json.created} imported. ${error ?? ""} Fix the problem and import again - rows already saved are skipped as duplicates.` });
      }
      // Snapshot each failed row's own original values before `rows` is
      // cleared below (on any partial success) - the "fix and retry" dialog
      // needs them, and this is the only place they still exist.
      setFailedRows(json.failed.map((f) => ({ ...f, data: rows[f.row - 2] ?? {}, status: "failed" as const })));
      if (json.created > 0 && stoppedAt === null) {
        toast({ variant: "success", title: `${json.created} staff member${json.created !== 1 ? "s" : ""} imported.` });
        setRows([]);
      }
    } catch {
      toast({ variant: "destructive", title: "Unable to import the staff. Check your connection and try again." });
    } finally {
      setIsImporting(false);
      setImportProgress(null);
    }
  }

  // ── Failed-row "fix and retry" dialog - reuses this SAME bulk import
  // endpoint with a single-row `records` array, which already has the right
  // semantics for one row of CSV-shaped data (optional password, designation
  // text mapping, lenient date parsing), so re-running the corrected row
  // through it is both simpler and guaranteed consistent with why the row
  // failed the first time. ─────────────────────────────────────────────────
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
      const res = await fetch("/api/college/supporting-staff/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ records: [fixTarget.form] }),
      });
      const json = await res.json() as ImportResult & { error?: string };
      if (!res.ok) { setFixError(json.error ?? "Unable to save"); return; }
      if (json.created >= 1) {
        toast({ variant: "success", title: `${fixTarget.form.name || "Staff member"} imported` });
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
  const missingRequired = rows.length > 0
    ? rows.some((r) => requiredKeys.some((k) => !r[k]?.trim()))
    : false;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Import Supporting Staff"
        description="Upload supporting staff records in bulk from an Excel or CSV file."
        actions={
          <Button variant="outline" asChild>
            <Link href="/college-office/non-technical-staff"><ArrowLeft className="h-4 w-4 mr-1" />Back to Supporting Staff</Link>
          </Button>
        }
      />

      {/* Step 1: Download Template */}
      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-semibold">1</span>Download Template</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Download the Excel template, fill in your staff data, and upload it below. All date fields must be in <strong>YYYY-MM-DD</strong> format.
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
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-semibold">2</span>Upload Filled File</CardTitle></CardHeader>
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
            <div className="flex flex-wrap items-center justify-between gap-2">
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
                    const missing = requiredKeys.some((k) => !row[k]?.trim());
                    return (
                      <tr key={i} className={`border-b ${missing ? "bg-red-50" : i % 2 === 0 ? "" : "bg-muted/20"}`}>
                        <td className="p-2 text-muted-foreground">{i + 2}</td>
                        {COLUMNS.filter((c) => rows.some((r) => r[c.key])).map((c) => (
                          <td key={c.key} className={`p-2 whitespace-nowrap ${c.required && !row[c.key]?.trim() ? "text-red-600 font-medium" : ""}`}>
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
            {missingRequired && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                Some rows have missing required fields (highlighted in red above). Those rows will be skipped during import.
              </div>
            )}
            {isImporting && <ImportProgress total={rows.length} done={importProgress?.done} />}
            <div className="flex gap-3">
              <Button onClick={() => void handleImport()} loading={isImporting} disabled={isImporting}>
                <Upload className="h-4 w-4 mr-2" />
                {importProgress ? `Importing ${importProgress.done} of ${importProgress.total}…` : `Import ${rows.length} Record${rows.length !== 1 ? "s" : ""}`}
              </Button>
              <Button variant="outline" disabled={isImporting} onClick={() => { setRows([]); setResult(null); }}>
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
                    <p className="text-sm text-amber-700">{result.warnings.length} field{result.warnings.length !== 1 ? "s" : ""} ignored due to invalid values</p>
                  )}
                </div>
              </div>
              {failedRows.length > 0 && (
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Skipped rows</p>
                    <FailedRowsDownload failed={stillFailed} columns={COLUMNS} filename="failed-supporting-staff" />
                  </div>
                  <p className="text-xs text-muted-foreground">To upload the downloaded file again, delete its Row and Reason columns first.</p>
                  <p className="text-xs text-muted-foreground">
                    Click <Pencil className="h-3 w-3 inline" /> on a row to correct it and import it on its own, without re-uploading the file.
                  </p>
                  <div className="rounded-lg border divide-y max-h-64 overflow-y-auto">
                    {failedRows.map((f) => (
                      <div key={f.row} className={`flex items-center justify-between gap-2 px-3 py-2 text-sm ${f.status === "fixed" ? "opacity-50" : ""}`}>
                        <div className="min-w-0">
                          <span className="text-muted-foreground">Row {f.row} · {f.data.name || f.employeeId}</span>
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
                            aria-label={`Edit and retry row ${f.row}`}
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
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Imported, but some fields were ignored.</p>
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
                  <Link href="/college-office/non-technical-staff">View Supporting Staff List</Link>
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
            <DialogDescription>Correct the fields that failed and save. Only this staff member is imported, using the same rules as the rest of the file.</DialogDescription>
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
                  departmentOptions={departmentNames}
                  departmentCodeOptions={departmentCodes}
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
