"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download, Upload } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { MarkDay } from "./MarkDay";
import { Summary } from "./Summary";
import { filterStaff, inView, StaffFilterRow, STAFF_VIEWS, type FilterablePerson, type StaffFilters } from "./filters";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/useToast";
import { MONTHLY_CODES, monthlySheetRows, readMonthlySheet, SHEET_FIXED_HEADERS, type SheetPerson, type UploadRow } from "@/lib/faculty/monthlyUploadSheet";
import type { UploadResult } from "@/lib/faculty/monthlyUpload";
import { parseExcelFile } from "@/lib/utils/csv";
import { formatDateTime } from "@/lib/utils";

// College Office's monthly attendance and leave for College / Admin faculty and Admin supporting staff (lib/faculty/monthlyUpload.ts):
// download the month's sheet, fill it, check it, then upload. Uploading a month again replaces it.

interface Roster {
  people: (SheetPerson & FilterablePerson)[];
  skipped: { name: string; reason: string }[];
  groupsOn: boolean;
  lastUpload: { at: string; byName: string } | null;
}

const thisMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
const leaveText = (leave: UploadResult["people"][number]["leave"]) => Object.entries(leave).map(([code, days]) => `${code} ${days}`).join(", ") || "-";

export default function FacultyMonthlyAttendancePage() {
  const { toast } = useToast();
  const [viewKey, setViewKey] = useState<string>(STAFF_VIEWS[0].key);
  const view = STAFF_VIEWS.find((v) => v.key === viewKey) ?? STAFF_VIEWS[0];
  const [tab, setTab] = useState("day");
  const [filters, setFilters] = useState<StaffFilters>({});
  const [month, setMonth] = useState(thisMonth);
  const [roster, setRoster] = useState<Roster | null>(null);
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [preview, setPreview] = useState<UploadResult | null>(null);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const clearFile = () => { setRows([]); setPreview(null); setFileName(""); if (fileRef.current) fileRef.current.value = ""; };

  const load = useCallback(async (m: string) => {
    setRoster(null); setError("");
    try {
      const res = await fetch(`/api/college/faculty-monthly-attendance?month=${m}`, { cache: "no-store" });
      const d = (await res.json()) as Roster & { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to load the staff.");
      setRoster(d);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load the staff."); }
  }, []);

  // Reloaded on opening the month tab, so days ticked meanwhile are counted.
  useEffect(() => { if (month && tab === "month") void load(month); }, [month, tab, load]);

  const people = inView(roster?.people ?? [], view);

  async function downloadTemplate() {
    if (!roster) return;
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Attendance", { views: [{ state: "frozen", xSplit: SHEET_FIXED_HEADERS.length, ySplit: 1 }] });
    sheet.addRows(monthlySheetRows(month, filterStaff(people, filters)));
    sheet.getRow(1).font = { bold: true };
    sheet.columns.forEach((c, i) => { c.width = i < SHEET_FIXED_HEADERS.length ? [14, 32, 30, 18, 24][i] : 11; c.numFmt = "@"; });
    const codes = workbook.addWorksheet("Codes");
    codes.addRows([["Code", "Meaning"], ...MONTHLY_CODES.map((c) => [c.code, c.meaning])]);
    codes.getRow(1).font = { bold: true };
    codes.columns = [{ width: 10 }, { width: 70 }];
    const buffer = await workbook.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${view.file}-attendance-${month}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function send(body: UploadRow[], apply: boolean) {
    const res = await fetch("/api/college/faculty-monthly-attendance", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ month, rows: body, apply }),
    });
    const d = (await res.json()) as UploadResult & { error?: string };
    if (!res.ok) throw new Error(d.error ?? "Unable to upload the file.");
    return d;
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(""); setPreview(null); setBusy(true); setFileName(file.name);
    try {
      const read = readMonthlySheet(month, await parseExcelFile(file));
      // A person of another list is left out here, so each list is only changed from its own view.
      const others = new Map((roster?.people ?? []).filter((p) => p.groupLabel !== view.label).map((p) => [p.employeeId.toLowerCase(), p.groupLabel]));
      const own = read.filter((r) => !others.has(r.employeeId.toLowerCase()));
      const leftOut = read.filter((r) => others.has(r.employeeId.toLowerCase()))
        .map((r) => ({ row: r.row, employeeId: r.employeeId, error: `In ${others.get(r.employeeId.toLowerCase())}. Upload this person from that view.` }));
      if (!own.length) throw new Error(`Unable to use this file. It has no ${view.title} staff.`);
      setRows(own);
      const checked = await send(own, false);
      setPreview({ ...checked, failed: [...leftOut, ...checked.failed] });
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to read the file."); clearFile(); }
    finally { setBusy(false); }
  }

  async function apply() {
    setConfirm(false); setBusy(true); setError("");
    try {
      const done = await send(rows, true);
      toast({ variant: "success", title: "Attendance uploaded.", description: `${done.people.length} staff recorded.` });
      clearFile();
      await load(month);
      setPreview(done);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to upload the file."); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Monthly Attendance"
        description="Attendance and leave the office records, kept separately for each staff list."
        actions={<Button variant="outline" asChild><Link href="/college-office/faculty"><ArrowLeft className="mr-2 h-4 w-4" />Back to Faculty</Link></Button>}
      />

      <SegmentedTabs options={STAFF_VIEWS.map((v) => ({ key: v.key, label: v.title }))} value={viewKey} onChange={(k) => { setViewKey(k); setFilters({}); setError(""); clearFile(); }} />

      <SegmentedTabs options={[{ key: "day", label: "Mark a Day" }, { key: "month", label: "Upload a Month" }, { key: "summary", label: "Summary" }]} value={tab} onChange={(k) => { setTab(k); clearFile(); }} />

      {tab === "day" ? <MarkDay key={view.key} view={view} filters={filters} onFilters={setFilters} /> : tab === "summary" ? <Summary key={view.key} view={view} filters={filters} onFilters={setFilters} /> : (
      <>
      <Card>
        <CardHeader><CardTitle className="text-base">1. Download the Sheet</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="month">Month</Label>
              <Input id="month" type="month" className="w-44" value={month} max={thisMonth()} onChange={(e) => { setMonth(e.target.value); clearFile(); }} />
            </div>
            <Button variant="outline" disabled={!filterStaff(people, filters).length} onClick={() => void downloadTemplate()}><Download className="mr-2 h-4 w-4" />Download Sheet</Button>
          </div>
          {!!people.length && <StaffFilterRow people={people} filters={filters} onChange={setFilters} />}
          {!roster && !error && <p className="text-muted-foreground">Loading...</p>}
          {roster && (
            <p className="text-muted-foreground">
              {filterStaff(people, filters).length} of {people.length} {view.title} staff are on this sheet.
              {roster.lastUpload ? ` Last file for this month, from any list, was uploaded on ${formatDateTime(new Date(roster.lastUpload.at))} by ${roster.lastUpload.byName}.` : " No file uploaded for this month yet."}
            </p>
          )}
          {!!roster?.skipped.length && <p className="text-muted-foreground">Not on the sheet: {roster.skipped.map((s) => `${s.name} (${s.reason})`).join(", ")}.</p>}
          {roster && !roster.groupsOn && (
            <p className="rounded-md border bg-muted p-3">
              These staff can still check in and apply for leave themselves. A day they checked in stays as it is unless the sheet says they were not present.
            </p>
          )}
          <p className="text-muted-foreground">A blank cell on a working day means Present. The Codes tab of the sheet lists every code.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">2. Upload the Filled Sheet</CardTitle></CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" disabled={busy || !roster} loading={busy && !preview} onClick={() => fileRef.current?.click()}><Upload className="mr-2 h-4 w-4" />Choose File</Button>
            {fileName && <span className="text-muted-foreground">{fileName}</span>}
            <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => void handleFile(e)} />
          </div>
          {error && <p className="text-destructive">{error}</p>}

          {preview && (
            <div className="space-y-3">
              <p className="font-medium">{preview.applied ? "Recorded" : "Preview, nothing is saved yet"}: {preview.people.length} staff.</p>
              {!!preview.failed.length && (
                <ul className="space-y-1 text-destructive">
                  {preview.failed.map((f) => <li key={`${f.row}-${f.employeeId}`}>Row {f.row} ({f.employeeId}): {f.error}</li>)}
                </ul>
              )}
              {(() => {
                const ids = new Set(people.map((p) => p.employeeId.toLowerCase()));
                const missing = preview.notInFile.filter((p) => ids.has(p.employeeId.toLowerCase()));
                return !!missing.length && <p className="text-muted-foreground">Not in the file, so left as they are: {missing.map((p) => p.name).join(", ")}.</p>;
              })()}
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      {["Employee ID", "Name", "Present", "Absent", "Half Days", "Leave", "Loss of Pay", "Notes"].map((h) => <th key={h} className="p-2 font-medium">{h}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {preview.people.map((p) => (
                      <tr key={p.employeeId} className="align-top">
                        <td className="p-2">{p.employeeId}</td><td className="p-2">{p.name}</td><td className="p-2 tabular-nums">{p.present}</td><td className="p-2 tabular-nums">{p.absent}</td>
                        <td className="p-2 tabular-nums">{p.halfDays}</td><td className="p-2">{leaveText(p.leave)}</td><td className="p-2 tabular-nums">{p.lopDays || "-"}</td>
                        <td className="p-2 text-muted-foreground">{p.notes.join(" ") || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!preview.applied && (
                <div className="flex gap-2">
                  <Button disabled={!preview.people.length} loading={busy} onClick={() => setConfirm(true)}>Upload Attendance</Button>
                  <Button variant="outline" disabled={busy} onClick={clearFile}>Cancel</Button>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      </>
      )}

      <ConfirmDialog
        open={confirm}
        onOpenChange={(o) => { if (!o) setConfirm(false); }}
        title="Upload this month's attendance?"
        description={`Attendance and leave balances of ${preview?.people.length ?? 0} staff will be updated. Anything uploaded earlier for them this month is replaced.${preview?.failed.length ? ` ${preview.failed.length} rows with errors will be left out.` : ""}`}
        confirmLabel="Upload"
        onConfirm={() => void apply()}
      />
    </div>
  );
}
