"use client";

import { FailedRowsDownload } from "@/components/shared/FailedRowsDownload";
import { importInChunks } from "@/lib/import/chunkedImport";
import { useRef, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/useToast";
import { toCSV, parseCSV, downloadCSV, matchHeaders, parseExcelFile, readFileAsText } from "@/lib/utils/csv";
import { LEAVE_IMPORT_COLUMNS, LEAVE_IMPORT_HINTS } from "@/lib/leave/importCsvColumns";
import { YEARLY_IMPORT_COLUMNS, YEARLY_IMPORT_HINTS } from "@/lib/leave/yearlyImport";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Download, Upload, CheckCircle2, XCircle, FileSpreadsheet, ArrowLeft, AlertTriangle } from "lucide-react";

type ParsedRow = Record<string, string>;
type ImportMode = "monthly" | "yearly";
type ImportResult = {
  created: number;
  leaveRecords?: number;
  yearlyRecords?: number;
  failed: { row: number; identifier: string; error: string }[];
};

export default function LeaveHistoryImportPage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [ignoredHeaders, setIgnoredHeaders] = useState<string[]>([]);
  const [parseError, setParseError] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  // Monthly = one row per employee per Payroll Month; Year-wise = one row per employee per year (with Jan-Dec columns).
  const [mode, setMode] = useState<ImportMode>("monthly");
  const COLUMNS = mode === "yearly" ? YEARLY_IMPORT_COLUMNS : LEAVE_IMPORT_COLUMNS;
  const HINTS = mode === "yearly" ? YEARLY_IMPORT_HINTS : LEAVE_IMPORT_HINTS;

  function changeMode(next: ImportMode) {
    if (next === mode) return;
    setMode(next);
    setRows([]);
    setIgnoredHeaders([]);
    setParseError("");
    setResult(null);
  }

  function downloadTemplate() {
    const headers = COLUMNS.map((c) => c.label);
    const sample1 = COLUMNS.map((c) => c.sample);
    downloadCSV(toCSV([headers, sample1]), mode === "yearly" ? "leave_history_yearly_import_template.csv" : "leave_history_import_template.csv");
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError("");
    setRows([]);
    setIgnoredHeaders([]);
    setResult(null);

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
        setParseError("None of the columns in this file matched the template. Make sure the header row is the first row, and its wording is close to the template.");
        return;
      }
      if (!Object.values(keyMap).includes("employeeId") && !Object.values(keyMap).includes("employeeName")) {
        setParseError("Unable to find an \"Employee Code\" or \"Employee Name\" column. Check your file's header row against the template.");
        return;
      }

      const unmatched = headers.filter((h, i) => h && !keyMap[i]);
      setIgnoredHeaders(unmatched);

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
    try {
      // Sent in chunks of 500 (the server's cap) with results merged and row numbers shifted back to
      // the file; a failing chunk stops the run, earlier chunks stay saved.
      const { merged, stoppedAt, error } = await importInChunks<ImportResult>(mode === "yearly" ? "/api/college/leave-history-report/import-yearly" : "/api/college/leave-history-report/import", rows, {
        onProgress: (done, total) => setImportProgress({ done, total }),
      });
      if (stoppedAt === 0) { toast({ variant: "destructive", title: error ?? "Unable to import the leave records." }); return; }
      const json = { ...merged, created: merged.created ?? 0, failed: merged.failed ?? [] } as ImportResult;
      setResult(json);
      if (stoppedAt !== null) {
        toast({ variant: "destructive", title: `Stopped after ${stoppedAt} of ${rows.length} rows`, description: `${json.created} imported. ${error ?? ""} Fix the problem and import again.` });
      }
      if (json.created > 0 && stoppedAt === null) {
        toast({ variant: "success", title: `${json.created} leave record${json.created !== 1 ? "s" : ""} imported.` });
        setRows([]);
      }
    } catch {
      toast({ variant: "destructive", title: "Unable to import the leave records. Check your connection and try again." });
    } finally {
      setIsImporting(false);
      setImportProgress(null);
    }
  }

  const requiredKeys = COLUMNS.filter((c) => c.required).map((c) => c.key);
  const missingRequired = rows.length > 0
    ? rows.some((r) => requiredKeys.some((k) => !r[k]?.trim()) || (!r.employeeId?.trim() && !r.employeeName?.trim()))
    : false;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Import Leave History"
        description="Record leave already taken in bulk, for periods before this module was in use or to fill gaps in the record."
        actions={
          <Button variant="outline" asChild>
            <Link href="/college-office/leave-history"><ArrowLeft className="h-4 w-4 mr-1" />Back to Leave History</Link>
          </Button>
        }
      />

      <SegmentedTabs
        value={mode}
        onChange={(v) => changeMode(v as ImportMode)}
        options={[
          { key: "monthly", label: "Month-wise" },
          { key: "yearly", label: "Year-wise" },
        ]}
      />

      {/* Step 1: Download Template */}
      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-semibold">1</span>Download Template</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">Download the CSV template, enter each employee&apos;s past leave records and upload it below.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-muted-foreground bg-muted/40 rounded-lg p-3">
            {HINTS.map((h) => <p key={h} className="flex items-start gap-1"><span className="text-primary mt-0.5">•</span>{h}</p>)}
          </div>
          <Button onClick={downloadTemplate} className="gap-2">
            <Download className="h-4 w-4" />Download Template (CSV)
          </Button>
        </CardContent>
      </Card>

      {/* Step 2: Upload CSV */}
      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><span className="h-6 w-6 rounded-full bg-primary text-primary-foreground text-xs flex items-center justify-center font-semibold">2</span>Upload File</CardTitle></CardHeader>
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
              <p className="text-xs text-muted-foreground mt-1">CSV and XLSX files are supported. Column headings are matched flexibly and extra columns are ignored.</p>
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
          {ignoredHeaders.length > 0 && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{ignoredHeaders.length} column{ignoredHeaders.length !== 1 ? "s" : ""} not tracked by this module and ignored: {ignoredHeaders.join(", ")}</span>
            </div>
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
                    const missing = requiredKeys.some((k) => !row[k]?.trim()) || (!row.employeeId?.trim() && !row.employeeName?.trim());
                    return (
                      <tr key={i} className={`border-b ${missing ? "bg-red-50" : i % 2 === 0 ? "" : "bg-muted/20"}`}>
                        <td className="p-2 text-muted-foreground">{i + 2}</td>
                        {COLUMNS.filter((c) => rows.some((r) => r[c.key])).map((c) => (
                          <td key={c.key} className={`p-2 whitespace-nowrap ${c.required && !row[c.key]?.trim() ? "text-red-600 font-medium" : ""}`}>
                            {row[c.key] || <span className="text-muted-foreground/40">-</span>}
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
            <div className="flex gap-3">
              {importProgress && <span className="text-sm text-muted-foreground self-center">Importing {importProgress.done} of {importProgress.total}…</span>}
              <Button onClick={() => void handleImport()} loading={isImporting} disabled={isImporting}>
                <Upload className="h-4 w-4 mr-2" />
                Import {rows.length} Record{rows.length !== 1 ? "s" : ""}
              </Button>
              <Button variant="outline" disabled={isImporting} onClick={() => { setRows([]); setResult(null); }}>
                Clear
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Result */}
      {result && (
        <Card className={result.created > 0 ? "border-green-200" : "border-red-200"}>
          <CardContent className="p-5 space-y-4">
            <div className="flex items-center gap-3">
              {result.created > 0
                ? <CheckCircle2 className="h-6 w-6 text-green-600 shrink-0" />
                : <XCircle className="h-6 w-6 text-red-600 shrink-0" />
              }
              <div>
                <p className="font-semibold">{result.created} record{result.created !== 1 ? "s" : ""} imported.</p>
                {result.yearlyRecords != null && (
                  <p className="text-sm text-muted-foreground">{result.leaveRecords ?? 0} leave entr{(result.leaveRecords ?? 0) === 1 ? "y" : "ies"} and {result.yearlyRecords} year{result.yearlyRecords === 1 ? "" : "s"} of Weekly Offs / Holidays</p>
                )}
                {result.failed.length > 0 && (
                  <p className="text-sm text-muted-foreground">{result.failed.length} row{result.failed.length !== 1 ? "s" : ""} skipped</p>
                )}
              </div>
            </div>
            {result.failed.length > 0 && (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Skipped rows</p>
                <FailedRowsDownload failed={result.failed} />
                </div>
                <div className="rounded-lg border divide-y max-h-48 overflow-y-auto">
                  {result.failed.map((f, i) => (
                    <div key={i} className="flex items-center justify-between px-3 py-2 text-sm gap-3">
                      <span className="text-muted-foreground shrink-0">Row {f.row} · {f.identifier}</span>
                      <span className="text-red-600 text-xs text-right">{f.error}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {result.created > 0 && (
              <Button asChild variant="outline" size="sm">
                <Link href="/college-office/leave-history">View Leave History</Link>
              </Button>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
