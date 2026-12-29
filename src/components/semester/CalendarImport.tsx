"use client";

import { useState } from "react";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { downloadCSV, parseCSVWithRowNumbers, parseExcelWorkbook, readFileAsText, toCSV } from "@/lib/utils/csv";
import { dmy } from "@/lib/utils";
import { ROMAN, semestersOfYear, templateRows, type CalendarSemester, programmeShort } from "@/lib/college/academicCalendar";
import { IMPORT_HEADERS, parseCalendarWorkbook, type CalendarImport as Parsed, type ImportedSemester } from "@/lib/college/academicCalendarImport";
import { semLabel } from "@/lib/academic/format";

// Academic Calendar > Import: fills the calendar's rows from a sheet (Semester | Description | From | To) instead of
// typing each line. The rows replace those of the semesters in the file on screen only - nothing is saved until the
// person presses Save Calendar, and the Semester Dates choices are suggested again from the new rows.
export function CalendarImport({ year, programme, academicYear, current, onApply }: {
  year: number; programme: string; academicYear: string; current: CalendarSemester[]; onApply: (imported: ImportedSemester[]) => void;
}) {
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<(Parsed & { sheet?: string }) | null>(null);
  const [busy, setBusy] = useState(false);

  function downloadTemplate() {
    const [first, second] = semestersOfYear(year);
    const rows = [first, second].flatMap((n, i) => templateRows(n, year, programmeShort(programme)).map((r) => [String(i + 1), r.description, "", ""]));
    downloadCSV(toCSV([[...IMPORT_HEADERS], ...rows]), `academic-calendar-${ROMAN[year]}-year-template.csv`);
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".xls")) throw new Error("Legacy .xls files are not supported. Save the file as .xlsx or .csv and try again.");
      const sheets = lower.endsWith(".csv")
        ? [{ name: file.name, ...parseCSVWithRowNumbers(await readFileAsText(file)) }]
        : await parseExcelWorkbook(file);
      setFileName(file.name);
      setParsed(parseCalendarWorkbook(sheets, year, academicYear));
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to read that file." });
    } finally {
      setBusy(false);
    }
  }

  const ok = parsed && parsed.problems.length === 0 && parsed.semesters.length > 0;
  const heldNow = (n: number) => current.find((s) => s.semester === n)?.rows.length ?? 0;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex">
          <input type="file" accept=".xlsx,.csv" className="hidden" onChange={onFile} disabled={busy} />
          <span className="inline-flex h-9 cursor-pointer items-center rounded-md border bg-background px-3 text-sm font-medium hover:bg-muted"><Upload className="mr-1.5 h-4 w-4" />Import From Excel</span>
        </label>
        <Button type="button" variant="ghost" size="sm" onClick={downloadTemplate}><Download className="mr-1 h-4 w-4" />Download Template</Button>
        <span className="text-xs text-muted-foreground">Reads the Semester / Description / From / To table (any sheet) or the printed calendar layout. Nothing is saved until you press Save Calendar.</span>
      </div>

      <Dialog open={!!parsed} onOpenChange={(o) => { if (!o) setParsed(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{ok ? "Import the Calendar Rows?" : "The File Could Not Be Imported"}</DialogTitle>
            <DialogDescription className="flex items-center gap-1.5"><FileSpreadsheet className="h-4 w-4" />{fileName}{parsed?.sheet && parsed.sheet !== fileName ? ` - sheet "${parsed.sheet}"` : ""}</DialogDescription>
          </DialogHeader>
          {parsed && !ok && (
            <div className="space-y-2">
              <p className="text-sm">Nothing was changed. Fix these in the file and import it again:</p>
              <ul className="max-h-60 space-y-1 overflow-auto rounded-md border p-2 text-sm">
                {parsed.problems.slice(0, 40).map((p, i) => <li key={i}><span className="font-medium">{p.rowNumber ? `Row ${p.rowNumber}: ` : ""}</span>{p.message}</li>)}
                {parsed.problems.length > 40 && <li className="text-muted-foreground">... and {parsed.problems.length - 40} more.</li>}
              </ul>
            </div>
          )}
          {parsed && ok && (
            <div className="space-y-2 text-sm">
              <p>These rows replace the ones now on screen. The Semester Dates choices are suggested again from them.</p>
              {parsed.semesters.map((s) => (
                <div key={s.semester} className="rounded-md border p-2">
                  <p className="font-medium">Semester {semLabel(s.semester, year)}: {s.rows.length} row{s.rows.length === 1 ? "" : "s"} (now {heldNow(s.semester)})</p>
                  <ul className="mt-1 max-h-32 space-y-0.5 overflow-auto text-xs text-muted-foreground">
                    {s.rows.map((r, i) => <li key={i}>{r.description}{r.from ? ` - ${dmy(r.from)}${r.to ? ` to ${dmy(r.to)}` : ""}` : ""}</li>)}
                  </ul>
                </div>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setParsed(null)}>{ok ? "Cancel" : "Close"}</Button>
            {ok && <Button onClick={() => { onApply(parsed!.semesters); setParsed(null); toast({ variant: "success", title: "Calendar rows imported. Check them, then press Save Calendar." }); }}>Replace Rows</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
