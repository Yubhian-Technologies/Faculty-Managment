"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { filterStaff, inView, StaffFilterRow, type FilterablePerson, type StaffFilters, type StaffView } from "./filters";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/useToast";
import { isLeaveCode, leaveEntries, type LeaveEntry, type RecordMode } from "./leaveEntries";
import { MONTHLY_CODES, monthlySheetRows, readMonthlySheet, SHEET_FIXED_HEADERS, type SheetPerson, type UploadRow } from "@/lib/faculty/monthlyUploadSheet";
import type { UploadResult } from "@/lib/faculty/monthlyUpload";
import { parseExcelFile } from "@/lib/utils/csv";
import { formatDateTime, formatDMY } from "@/lib/utils";

// Download the month's sheet, fill it, check it, then upload.
// Attendance: one upload replaces the month (lib/faculty/monthlyUpload.ts). Leave: only the filled cells are saved,
// one date at a time, so attendance already recorded on other days is never touched.

interface Roster {
  people: (SheetPerson & FilterablePerson)[];
  skipped: { name: string; reason: string }[];
  groupsOn: boolean;
  lastUpload: { at: string; byName: string } | null;
}

const thisMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const leaveText = (leave: UploadResult["people"][number]["leave"]) => Object.entries(leave).map(([code, days]) => `${code} ${days}`).join(", ") || "-";

export function MonthImport({ mode, view, filters, onFilters, onSaved }: { mode: RecordMode; view: StaffView; filters: StaffFilters; onFilters: (f: StaffFilters) => void; onSaved: () => void }) {
  const { toast } = useToast();
  const leaveMode = mode === "leave";
  const [month, setMonth] = useState(thisMonth);
  const [roster, setRoster] = useState<Roster | null>(null);
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [preview, setPreview] = useState<UploadResult | null>(null);
  const [entries, setEntries] = useState<LeaveEntry[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const clearFile = () => { setRows([]); setPreview(null); setEntries([]); setProblems([]); setFileName(""); if (fileRef.current) fileRef.current.value = ""; };

  const load = useCallback(async (m: string) => {
    setRoster(null); setError("");
    try {
      const res = await fetch(`/api/college/faculty-monthly-attendance?month=${m}`, { cache: "no-store" });
      const d = (await res.json()) as Roster & { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Unable to load the staff.");
      setRoster(d);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load the staff."); }
  }, []);

  useEffect(() => { if (month) void load(month); }, [month, load]);

  const people = inView(roster?.people ?? [], view);
  const onSheet = filterStaff(people, filters);
  const nameOf = new Map(people.map((p) => [p.employeeId.toLowerCase(), p.name]));

  async function downloadTemplate() {
    if (!roster) return;
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(leaveMode ? "Leave" : "Attendance", { views: [{ state: "frozen", xSplit: SHEET_FIXED_HEADERS.length, ySplit: 1 }] });
    sheet.addRows(monthlySheetRows(month, onSheet));
    sheet.getRow(1).font = { bold: true };
    sheet.columns.forEach((c, i) => { c.width = i < SHEET_FIXED_HEADERS.length ? [14, 32, 30, 18, 24][i] : 11; c.numFmt = "@"; });
    const codes = workbook.addWorksheet("Codes");
    const listed = leaveMode
      ? [{ code: "(blank)", meaning: "No change to that day" }, ...MONTHLY_CODES.filter((c) => isLeaveCode(c.code)), { code: "P", meaning: "Present (cancels a leave entered for that day)" }]
      : MONTHLY_CODES;
    codes.addRows([["Code", "Meaning"], ...listed.map((c) => [c.code, c.meaning])]);
    codes.getRow(1).font = { bold: true };
    codes.columns = [{ width: 10 }, { width: 70 }];
    const buffer = await workbook.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${view.file}-${mode}-${month}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function post(body: object) {
    const res = await fetch("/api/college/faculty-monthly-attendance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = (await res.json()) as UploadResult & { error?: string };
    if (!res.ok) throw new Error(d.error ?? "Unable to upload the file.");
    return d;
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(""); setPreview(null); setEntries([]); setProblems([]); setBusy(true); setFileName(file.name);
    try {
      const read = readMonthlySheet(month, await parseExcelFile(file));
      // A person of another group is left out here, so each group is only changed from its own selection.
      const others = new Map((roster?.people ?? []).filter((p) => p.groupLabel !== view.label).map((p) => [p.employeeId.toLowerCase(), p.groupLabel]));
      const own = read.filter((r) => !others.has(r.employeeId.toLowerCase()));
      const leftOut = read.filter((r) => others.has(r.employeeId.toLowerCase()))
        .map((r) => ({ row: r.row, employeeId: r.employeeId, error: `In ${others.get(r.employeeId.toLowerCase())}. Upload this person under that group.` }));
      if (!own.length) throw new Error(`Unable to use this file. It has no ${view.title} staff.`);
      if (leaveMode) {
        const found = leaveEntries(own, new Set(nameOf.keys()), todayIST());
        setEntries(found.entries);
        setProblems([...leftOut.map((f) => `Row ${f.row} (${f.employeeId}): ${f.error}`), ...found.problems]);
        if (!found.entries.length && !found.problems.length) throw new Error("The file has no leave filled in.");
      } else {
        setRows(own);
        const checked = await post({ month, rows: own, apply: false });
        setPreview({ ...checked, failed: [...leftOut, ...checked.failed] });
      }
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to read the file."); clearFile(); }
    finally { setBusy(false); }
  }

  async function applyAttendance() {
    const done = await post({ month, rows, apply: true });
    toast({ variant: "success", title: "Attendance uploaded.", description: `${done.people.length} staff recorded.` });
    clearFile();
    await load(month);
    setPreview(done);
  }

  async function applyLeave() {
    const refused: string[] = [];
    let saved = 0;
    for (const date of [...new Set(entries.map((x) => x.date))].sort()) {
      const marks = entries.filter((x) => x.date === date).map((x) => ({ employeeId: x.employeeId, code: x.code }));
      const done = await post({ date, marks });
      saved += done.people.length;
      refused.push(...done.failed.map((f) => `${f.employeeId}, ${formatDMY(date)}: ${f.error}`));
    }
    toast({ variant: "success", title: "Leave uploaded.", description: `${saved} entries saved.` });
    clearFile();
    setProblems(refused);
  }

  async function apply() {
    setConfirm(false); setBusy(true); setError("");
    try {
      if (leaveMode) await applyLeave(); else await applyAttendance();
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to upload the file."); }
    finally { setBusy(false); }
  }

  return (
    <>
      <Card>
        <CardHeader><CardTitle className="text-base">1. Download the Sheet</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="month">Month</Label>
              <Input id="month" type="month" className="w-44" value={month} max={thisMonth()} onChange={(e) => { setMonth(e.target.value); clearFile(); }} />
            </div>
            <Button variant="outline" disabled={!onSheet.length} onClick={() => void downloadTemplate()}><Download className="mr-2 h-4 w-4" />Download Sheet</Button>
          </div>
          {!!people.length && <StaffFilterRow people={people} filters={filters} onChange={onFilters} />}
          {!roster && !error && <p className="text-muted-foreground">Loading...</p>}
          {roster && (
            <p className="text-muted-foreground">
              {onSheet.length} of {people.length} {view.title} staff are on this sheet.
              {!leaveMode && (roster.lastUpload ? ` Last file for this month, from any group, was uploaded on ${formatDateTime(new Date(roster.lastUpload.at))} by ${roster.lastUpload.byName}.` : " No file uploaded for this month yet.")}
            </p>
          )}
          {!!roster?.skipped.length && <p className="text-muted-foreground">Not on the sheet: {roster.skipped.map((s) => `${s.name} (${s.reason})`).join(", ")}.</p>}
          {roster && !roster.groupsOn && (
            <p className="rounded-md border bg-muted p-3">
              These staff can still check in and apply for leave themselves. A day they checked in stays as it is unless the office records them as not present.
            </p>
          )}
          <p className="text-muted-foreground">
            {leaveMode ? "Fill only the days of leave. A blank cell changes nothing." : "A blank cell on a working day means Present."} The Codes tab of the sheet lists every code.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">2. Upload the Filled Sheet</CardTitle></CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" disabled={busy || !roster} loading={busy && !preview && !entries.length} onClick={() => fileRef.current?.click()}><Upload className="mr-2 h-4 w-4" />Choose File</Button>
            {fileName && <span className="text-muted-foreground">{fileName}</span>}
            <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => void handleFile(e)} />
          </div>
          {error && <p className="text-destructive">{error}</p>}
          {!!problems.length && <ul className="space-y-1 text-destructive">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}

          {!!entries.length && (
            <div className="space-y-3">
              <p className="font-medium">Preview, nothing is saved yet: {entries.length} leave entries.</p>
              <div className="max-h-96 overflow-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      {["Employee ID", "Name", "Date", "Leave"].map((h) => <th key={h} className="p-2 font-medium">{h}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {entries.map((x) => (
                      <tr key={`${x.employeeId}-${x.date}`}>
                        <td className="p-2">{x.employeeId}</td><td className="p-2">{nameOf.get(x.employeeId.toLowerCase())}</td>
                        <td className="p-2 tabular-nums">{formatDMY(x.date)}</td><td className="p-2">{x.code === "P" ? "Cancel Leave" : x.code}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex gap-2">
                <Button loading={busy} onClick={() => setConfirm(true)}>Upload Leave</Button>
                <Button variant="outline" disabled={busy} onClick={clearFile}>Cancel</Button>
              </div>
            </div>
          )}

          {preview && (
            <div className="space-y-3">
              <p className="font-medium">{preview.applied ? "Recorded" : "Preview, nothing is saved yet"}: {preview.people.length} staff.</p>
              {!!preview.failed.length && (
                <ul className="space-y-1 text-destructive">
                  {preview.failed.map((f) => <li key={`${f.row}-${f.employeeId}`}>Row {f.row} ({f.employeeId}): {f.error}</li>)}
                </ul>
              )}
              {(() => {
                const missing = preview.notInFile.filter((p) => nameOf.has(p.employeeId.toLowerCase()));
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

      <ConfirmDialog
        open={confirm}
        onOpenChange={(o) => { if (!o) setConfirm(false); }}
        title={leaveMode ? "Upload these leave entries?" : "Upload this month's attendance?"}
        description={leaveMode
          ? `${entries.length} leave entries will be saved and leave balances updated. Other days are not changed.`
          : `Attendance and leave balances of ${preview?.people.length ?? 0} staff will be updated. Anything uploaded earlier for them this month is replaced.${preview?.failed.length ? ` ${preview.failed.length} rows with errors will be left out.` : ""}`}
        confirmLabel="Upload"
        onConfirm={() => void apply()}
      />
    </>
  );
}
