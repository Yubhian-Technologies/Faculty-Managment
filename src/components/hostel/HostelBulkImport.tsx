"use client";

import { useState } from "react";
import { Download, Loader2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { api } from "@/lib/theatre/client";
import {
  downloadCSV, normalizeHeader, parseCSVWithRowNumbers, parseExcelFileWithRowNumbers, readFileAsText, toCSV,
} from "@/lib/utils/csv";
import type { AllotmentImportCheckRow, RoomImportCheckRow } from "@/lib/hostel/bulkImport";

async function readSpreadsheet(file: File): Promise<{ headers: string[]; rows: { rowNumber: number; cells: string[] }[] }> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".xls")) {
    throw new Error("Legacy .xls files aren't supported - re-save as .xlsx or .csv and try again.");
  }
  const parsed = lower.endsWith(".csv")
    ? parseCSVWithRowNumbers(await readFileAsText(file))
    : await parseExcelFileWithRowNumbers(file, "/api/hostel/parse-excel");
  if (parsed.rows.length < 2) throw new Error("That file has no data rows under the header.");
  const headers = parsed.rows[0].map((h) => normalizeHeader(h));
  const rows = parsed.rows.slice(1).map((cells, i) => ({
    rowNumber: parsed.rowNumbers[i + 1] ?? i + 2,
    cells,
  }));
  return { headers, rows };
}

export function RoomExcelImport({
  blockId,
  blockName,
  open,
  onOpenChange,
  onImported,
}: {
  blockId?: string;
  blockName?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}) {
  const [fileName, setFileName] = useState("");
  const [rawRows, setRawRows] = useState<{ rowNumber: number; block: string; floor: string; roomNo: string; ac: string; beds: string }[]>([]);
  const [results, setResults] = useState<RoomImportCheckRow[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const readyCount = (results ?? []).filter((r) => r.status === "READY").length;
  const problemCount = (results ?? []).filter((r) => r.status === "PROBLEM").length;

  function resetState() {
    setResults(null);
    setRawRows([]);
    setFileName("");
    setError("");
  }

  function downloadTemplate() {
    downloadCSV(
      toCSV([
        ["Block Code", "Floor", "Room No", "AC (Yes/No)", "Beds"],
        ["A", "0", "G01", "No", "4"],
        ["A", "1", "101", "Yes", "2"],
      ]),
      "hostel_rooms_template.csv",
    );
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(""); setResults(null); setRawRows([]); setFileName(file.name);
    setBusy(true);
    try {
      const { headers, rows } = await readSpreadsheet(file);
      const find = (re: RegExp) => headers.findIndex((h) => re.test(h));
      const blockAt = find(/^(block|block code|block name)$/);
      const floorAt = find(/floor/);
      const roomAt = find(/(room|room no|room number)/);
      const acAt = find(/\bac\b|air/);
      const bedsAt = find(/bed/);
      if (floorAt < 0 || roomAt < 0 || bedsAt < 0) {
        setError('The file needs "Floor", "Room No", and "Beds" columns (plus optional "Block Code" and "AC").');
        return;
      }
      const mapped = rows
        .map((r) => ({
          rowNumber: r.rowNumber,
          block: blockAt >= 0 ? (r.cells[blockAt] ?? "").trim() : "",
          floor: (r.cells[floorAt] ?? "").trim(),
          roomNo: (r.cells[roomAt] ?? "").trim(),
          ac: acAt >= 0 ? (r.cells[acAt] ?? "").trim() : "",
          beds: (r.cells[bedsAt] ?? "").trim(),
        }))
        .filter((r) => r.block || r.floor || r.roomNo || r.beds);
      if (mapped.length === 0) { setError("Every row in that file is empty."); return; }
      setRawRows(mapped);
      const res = await api<{ results: RoomImportCheckRow[] }>("/api/hostel/rooms/import", "POST", {
        action: "check", blockId, rows: mapped,
      });
      setResults(res.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to check the file.");
    } finally {
      setBusy(false);
    }
  }

  async function handleApply() {
    if (!readyCount) return;
    setBusy(true);
    try {
      const res = await api<{ added: number; results: RoomImportCheckRow[] }>("/api/hostel/rooms/import", "POST", {
        action: "apply", blockId, rows: rawRows,
      });
      toast({ title: `${res.added} room${res.added === 1 ? "" : "s"} imported.` });
      resetState();
      onOpenChange(false);
      onImported();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "Unable to import rooms.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resetState();
        onOpenChange(next);
      }}
    >
      <DialogContent className="w-[calc(100vw-2rem)] mx-0 rounded-2xl sm:w-full sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import Rooms from Excel / CSV</DialogTitle>
          <DialogDescription>
            Upload rooms across one or multiple blocks. Blank Block Code uses {blockName ? `the selected block (${blockName})` : "the selected block"}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={downloadTemplate}>
              <Download className="h-4 w-4 mr-1.5" />Template
            </Button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              <span>{fileName || "Choose .xlsx or .csv"}</span>
              <input type="file" accept=".xlsx,.csv" className="hidden" onChange={handleFile} disabled={busy} />
            </label>
            {results && readyCount > 0 && (
              <Button size="sm" disabled={busy} onClick={handleApply}>
                Import {readyCount} Room{readyCount === 1 ? "" : "s"}
              </Button>
            )}
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          {results && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200">{readyCount} Ready</Badge>
                {problemCount > 0 && <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200">{problemCount} Problems</Badge>}
              </div>
              <div className="max-h-60 overflow-auto rounded-lg border">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b bg-muted/40 text-left">
                      <th className="p-2">Row</th><th className="p-2">Block</th><th className="p-2">Floor</th><th className="p-2">Room</th><th className="p-2">Type</th><th className="p-2">Beds</th><th className="p-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.map((r) => (
                      <tr key={r.rowNumber} className="border-b last:border-0">
                        <td className="p-2">{r.rowNumber}</td>
                        <td className="p-2">{r.blockName ?? (r.blockInput || "—")}</td>
                        <td className="p-2">{r.floor === undefined ? "—" : r.floor === 0 ? "Ground" : r.floor}</td>
                        <td className="p-2">{r.roomNo || "—"}</td>
                        <td className="p-2">{r.ac ? "AC" : "Non-AC"}</td>
                        <td className="p-2">{r.beds ?? "—"}</td>
                        <td className={`p-2 ${r.status === "READY" ? "text-green-700" : "text-destructive"}`}>{r.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AllotmentExcelImport({
  collegeId,
  collegeName,
  open,
  onOpenChange,
  onImported,
}: {
  collegeId?: string;
  collegeName?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}) {
  const [fileName, setFileName] = useState("");
  const [rawRows, setRawRows] = useState<{ rowNumber: number; college: string; regdNo: string; block: string; roomNo: string; bedNo: string }[]>([]);
  const [results, setResults] = useState<AllotmentImportCheckRow[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const readyCount = (results ?? []).filter((r) => r.status === "READY").length;
  const problemCount = (results ?? []).filter((r) => r.status === "PROBLEM").length;

  function resetState() {
    setResults(null);
    setRawRows([]);
    setFileName("");
    setError("");
  }

  function downloadTemplate() {
    downloadCSV(
      toCSV([
        ["College", "Register Number", "Block", "Room No", "Bed No"],
        ["", "24A91A0501", "A", "G01", "1"],
      ]),
      "hostel_allotments_template.csv",
    );
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(""); setResults(null); setRawRows([]); setFileName(file.name);
    setBusy(true);
    try {
      const { headers, rows } = await readSpreadsheet(file);
      const find = (re: RegExp) => headers.findIndex((h) => re.test(h));
      const collegeAt = find(/^college/);
      const regdAt = find(/(register|regd|roll)/);
      const blockAt = find(/block/);
      const roomAt = find(/(room|room no|room number)/);
      const bedAt = find(/bed/);
      if (regdAt < 0 || blockAt < 0 || roomAt < 0 || bedAt < 0) {
        setError('The file needs "Register Number", "Block", "Room No", and "Bed No" columns (plus optional "College").');
        return;
      }
      const mapped = rows
        .map((r) => ({
          rowNumber: r.rowNumber,
          college: collegeAt >= 0 ? (r.cells[collegeAt] ?? "").trim() : "",
          regdNo: (r.cells[regdAt] ?? "").trim(),
          block: (r.cells[blockAt] ?? "").trim(),
          roomNo: (r.cells[roomAt] ?? "").trim(),
          bedNo: (r.cells[bedAt] ?? "").trim(),
        }))
        .filter((r) => r.college || r.regdNo || r.block || r.roomNo || r.bedNo);
      if (mapped.length === 0) { setError("Every row in that file is empty."); return; }
      setRawRows(mapped);
      const res = await api<{ results: AllotmentImportCheckRow[] }>("/api/hostel/allotments/import", "POST", {
        action: "check", collegeId, rows: mapped,
      });
      setResults(res.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to check the file.");
    } finally {
      setBusy(false);
    }
  }

  async function handleApply() {
    if (!readyCount) return;
    setBusy(true);
    try {
      const res = await api<{ allotted: number; failed: number; results: AllotmentImportCheckRow[] }>("/api/hostel/allotments/import", "POST", {
        action: "apply", collegeId, rows: rawRows,
      });
      toast({
        title: `${res.allotted} student${res.allotted === 1 ? "" : "s"} allotted.`,
        ...(res.failed > 0 ? { description: `${res.failed} row(s) could not be allotted.`, variant: "destructive" as const } : {}),
      });
      if (res.failed === 0) {
        resetState();
        onOpenChange(false);
      } else {
        setResults(res.results);
      }
      onImported();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "Unable to allot students.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resetState();
        onOpenChange(next);
      }}
    >
      <DialogContent className="w-[calc(100vw-2rem)] mx-0 rounded-2xl sm:w-full sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Bulk Allot Rooms from Excel / CSV</DialogTitle>
          <DialogDescription>
            Upload student bed assignments. Blank College uses {collegeName ? `the selected college (${collegeName})` : "the selected college"}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={downloadTemplate}>
              <Download className="h-4 w-4 mr-1.5" />Template
            </Button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              <span>{fileName || "Choose .xlsx or .csv"}</span>
              <input type="file" accept=".xlsx,.csv" className="hidden" onChange={handleFile} disabled={busy} />
            </label>
            {results && readyCount > 0 && (
              <Button size="sm" disabled={busy} onClick={handleApply}>
                Allot {readyCount} Student{readyCount === 1 ? "" : "s"}
              </Button>
            )}
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          {results && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200">{readyCount} Ready</Badge>
                {problemCount > 0 && <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200">{problemCount} Problems</Badge>}
              </div>
              <div className="max-h-60 overflow-auto rounded-lg border">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b bg-muted/40 text-left">
                      <th className="p-2">Row</th><th className="p-2">Regd. No</th><th className="p-2">Student</th><th className="p-2">Block / Room / Bed</th><th className="p-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.map((r) => (
                      <tr key={r.rowNumber} className="border-b last:border-0">
                        <td className="p-2">{r.rowNumber}</td>
                        <td className="p-2">{r.regdNo || "—"}</td>
                        <td className="p-2">{r.studentName || "—"}</td>
                        <td className="p-2">{[r.blockName ?? r.blockInput, r.roomNo, r.bedNo ? `Bed ${r.bedNo}` : ""].filter(Boolean).join(" · ") || "—"}</td>
                        <td className={`p-2 ${r.status === "READY" ? "text-green-700" : "text-destructive"}`}>{r.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
