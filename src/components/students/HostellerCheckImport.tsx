"use client";

import { useMemo, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { Download, Upload, Loader2 } from "lucide-react";
import { parseCSVWithRowNumbers, parseExcelFileWithRowNumbers, readFileAsText, toCSV, downloadCSV, normalizeHeader } from "@/lib/utils/csv";
import { isUpdatable, type HostellerOutcome } from "@/lib/students/hostellerSync";

// Compares a sheet of "S No | Register Number | Hosteller (Yes/No)" with what each student's record holds.
// Green = the record already agrees, red = it disagrees / is a row that can't be used, amber = record has no answer.
// Nothing is written until Update is pressed; only the rows that disagree or are empty are written.

interface FileRow { rowNumber: number; sNo: string; roll: string; answer: string }
interface RowResult {
  rowNumber: number; roll: string; outcome: HostellerOutcome; answer: boolean | null; db: boolean | null;
  name?: string; classLabel?: string;
}

const MAX_APPLY = 100;
const yn = (v: boolean | null) => (v === null ? "Not set" : v ? "Yes" : "No");
const OUTCOME_TEXT: Record<HostellerOutcome, string> = {
  MATCH: "Matches", MISMATCH: "Different", NOT_SET: "Not set in record", NOT_FOUND: "Regd. No not found",
  AMBIGUOUS: "Regd. No on two students", BAD_ANSWER: "Answer is not Yes / No", BAD_ROLL: "Regd. No missing", DUPLICATE_IN_FILE: "Repeated in the file",
};
const tone = (o: HostellerOutcome) => (o === "MATCH" ? "green" : o === "NOT_SET" ? "amber" : "red");
const TONE_CLASS = {
  green: "bg-green-100 text-green-800", amber: "bg-amber-100 text-amber-800", red: "bg-red-100 text-red-800",
} as const;

type Filter = "all" | "match" | "update" | "problems";

export function HostellerCheckImport() {
  const [fileName, setFileName] = useState("");
  const [fileRows, setFileRows] = useState<FileRow[]>([]);
  const [results, setResults] = useState<RowResult[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");

  const byRow = useMemo(() => new Map(fileRows.map((r) => [r.rowNumber, r])), [fileRows]);
  const counts = useMemo(() => {
    const c = { match: 0, update: 0, problems: 0 };
    for (const r of results ?? []) {
      if (r.outcome === "MATCH") c.match++;
      else if (isUpdatable(r.outcome)) c.update++;
      else c.problems++;
    }
    return c;
  }, [results]);

  const shown = useMemo(() => {
    const all = results ?? [];
    if (filter === "match") return all.filter((r) => r.outcome === "MATCH");
    if (filter === "update") return all.filter((r) => isUpdatable(r.outcome));
    if (filter === "problems") return all.filter((r) => r.outcome !== "MATCH" && !isUpdatable(r.outcome));
    return all;
  }, [results, filter]);

  function downloadTemplate() {
    downloadCSV(toCSV([["S No", "Register Number", "Hosteller (Yes/No)"], ["1", "", ""]]), "hosteller_check_template.csv");
  }

  async function check(rows: FileRow[]) {
    setBusy(true);
    try {
      const res = await fetch("/api/college/students/hosteller-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "check", rows: rows.map((r) => ({ rowNumber: r.rowNumber, roll: r.roll, answer: r.answer })) }),
      });
      const json = (await res.json()) as { results?: RowResult[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to check the file.");
      setResults(json.results ?? []);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to check the file." });
    } finally {
      setBusy(false);
    }
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(""); setResults(null); setFileRows([]); setFileName(file.name); setFilter("all");
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".xls")) { setError("Legacy .xls files aren't supported - re-save as .xlsx or .csv and try again."); return; }
    try {
      const parsed = lower.endsWith(".csv") ? parseCSVWithRowNumbers(await readFileAsText(file)) : await parseExcelFileWithRowNumbers(file);
      if (parsed.rows.length < 2) { setError("That file has no rows under the header."); return; }
      const headers = parsed.rows[0].map((h) => normalizeHeader(h));
      const find = (re: RegExp) => headers.findIndex((h) => re.test(h));
      const rollAt = find(/(register|regd|roll)/);
      const hostAt = find(/hostel/);
      const sNoAt = find(/^s ?no|^sl ?no|^sno|serial/);
      if (rollAt < 0 || hostAt < 0) { setError('The file needs a "Register Number" column and a "Hosteller (Yes/No)" column.'); return; }
      const rows: FileRow[] = parsed.rows.slice(1).map((cells, i) => ({
        rowNumber: parsed.rowNumbers[i + 1] ?? i + 2,
        sNo: sNoAt >= 0 ? (cells[sNoAt] ?? "").trim() : String(i + 1),
        roll: (cells[rollAt] ?? "").trim(),
        answer: (cells[hostAt] ?? "").trim(),
      })).filter((r) => r.roll || r.answer);
      if (rows.length === 0) { setError("Every row in that file is empty."); return; }
      if (rows.length > 2000) { setError(`That file has ${rows.length} rows - split it into files of 2,000 or fewer.`); return; }
      setFileRows(rows);
      await check(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to read that file.");
    }
  }

  async function update() {
    const todo = (results ?? []).filter((r) => isUpdatable(r.outcome));
    if (todo.length === 0) return;
    setBusy(true);
    const runId = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random().toString(16).slice(2)}`).replace(/-/g, "");
    let updated = 0, failed = 0, stopped = "";
    for (let i = 0; i < todo.length; i += MAX_APPLY) {
      setProgress(`Updating ${i + 1}-${Math.min(i + MAX_APPLY, todo.length)} of ${todo.length}...`);
      try {
        const res = await fetch("/api/college/students/hosteller-sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "apply", runId, fileName,
            rows: todo.slice(i, i + MAX_APPLY).map((r) => ({ rowNumber: r.rowNumber, roll: r.roll, answer: byRow.get(r.rowNumber)?.answer ?? "" })),
          }),
        });
        const json = (await res.json().catch(() => ({}))) as { updated?: number; failed?: unknown[]; error?: string };
        if (!res.ok) { stopped = json.error ?? "A batch could not be updated."; break; }
        updated += json.updated ?? 0;
        failed += json.failed?.length ?? 0;
      } catch {
        stopped = "Network error - the run was stopped.";
        break;
      }
    }
    setProgress("");
    toast({
      variant: stopped || failed > 0 ? "destructive" : "success",
      title: `${updated} student${updated !== 1 ? "s" : ""} updated`,
      ...(stopped ? { description: `${stopped} Everything before it was saved.` } : failed > 0 ? { description: `${failed} row(s) could not be updated.` } : {}),
    });
    await check(fileRows); // shows what is true now, so a second Update is a no-op
  }

  function downloadReport() {
    downloadCSV(
      toCSV([
        ["S No", "Register Number", "Hosteller (File)", "Student", "Class", "Hosteller (Record)", "Result"],
        ...(results ?? []).map((r) => [byRow.get(r.rowNumber)?.sNo ?? "", r.roll, byRow.get(r.rowNumber)?.answer ?? "", r.name ?? "", r.classLabel ?? "", yn(r.db), OUTCOME_TEXT[r.outcome]]),
      ]),
      `hosteller-check-${new Date().toISOString().slice(0, 10)}.csv`
    );
  }

  const chip = (key: Filter, label: string, n?: number) => (
    <button
      key={key} type="button" onClick={() => setFilter(key)}
      className={`rounded-full border px-3 py-1 text-xs font-medium ${filter === key ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
    >
      {label}{n !== undefined ? ` (${n})` : ""}
    </button>
  );

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="Hosteller Check"
        description="Upload Register Numbers with Yes / No for Hosteller. Each row is compared with the student's record. Nothing is saved until you press Update."
      />
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 pt-6">
          <Button variant="outline" onClick={downloadTemplate}><Download className="h-4 w-4 mr-1" />Download Template</Button>
          <label className="inline-flex">
            <input type="file" accept=".xlsx,.csv" className="hidden" onChange={handleFile} disabled={busy} />
            <span className="inline-flex h-10 cursor-pointer items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">
              <Upload className="h-4 w-4 mr-1" />Upload File
            </span>
          </label>
          {fileName && <span className="text-sm text-muted-foreground">{fileName}</span>}
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        </CardContent>
      </Card>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {results && (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="flex flex-wrap items-center gap-2">
              {chip("all", "All", results.length)}
              {chip("match", "Matches", counts.match)}
              {chip("update", "To update", counts.update)}
              {chip("problems", "Problems", counts.problems)}
              <Button variant="outline" size="sm" className="ml-auto" onClick={downloadReport}><Download className="h-4 w-4 mr-1" />Download Report</Button>
            </div>

            <div className="max-h-[60vh] overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted text-left">
                  <tr>
                    <th className="p-2">S No</th><th className="p-2">Register Number</th><th className="p-2">Student</th>
                    <th className="p-2">Hosteller (File)</th><th className="p-2">Hosteller (Record)</th><th className="p-2">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const t = tone(r.outcome);
                    return (
                      <tr key={r.rowNumber} className="border-t">
                        <td className="p-2">{byRow.get(r.rowNumber)?.sNo}</td>
                        <td className="p-2 font-mono">{r.roll}</td>
                        <td className="p-2">{r.name ? <>{r.name}<div className="text-xs text-muted-foreground">{r.classLabel}</div></> : "-"}</td>
                        <td className="p-2">{r.answer === null ? byRow.get(r.rowNumber)?.answer || "-" : yn(r.answer)}</td>
                        <td className="p-2"><span className={`rounded px-2 py-0.5 text-xs font-medium ${TONE_CLASS[t]}`}>{r.outcome === "NOT_FOUND" ? "-" : yn(r.db)}</span></td>
                        <td className="p-2"><span className={`rounded px-2 py-0.5 text-xs font-medium ${TONE_CLASS[t]}`}>{OUTCOME_TEXT[r.outcome]}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end gap-3">
              {progress && <span className="text-sm text-muted-foreground">{progress}</span>}
              <Button onClick={update} disabled={busy || counts.update === 0}>
                {counts.update === 0 ? "Nothing to Update" : `Update ${counts.update} Student${counts.update !== 1 ? "s" : ""}`}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
