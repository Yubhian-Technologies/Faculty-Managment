"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, Upload } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/useToast";
import { downloadCSV, parseCSV, parseExcelWorkbook, readFileAsText, toCSV } from "@/lib/utils/csv";
import { formatDateTime } from "@/lib/utils";
import { changesOf, extractRegdNos, HOSTELLER_LIST_YEARS, type HostellerPlan, type SheetRegdNos } from "@/lib/students/hostellerList";
import type { HostellerRun } from "@/lib/students/hostellerListServer";

interface Group { course: string; year: number; students: number; hostellers: number; dayScholars: number; notSet: number }

const URL_ = "/api/college/students/hosteller-list";
const yn = (v: boolean | null) => (v === null ? "Not set" : v ? "Yes" : "No");
const PAGE = 100;

async function call<T>(init?: RequestInit): Promise<T> {
  const res = await fetch(URL_, init);
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to complete the request.");
  return json;
}
const post = <T,>(body: unknown) => call<T>({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

type View = "all" | "update" | "same" | "unmatched" | "noRoll";

export function HostellerListImport() {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [runs, setRuns] = useState<HostellerRun[]>([]);
  const [years, setYears] = useState<number[]>(HOSTELLER_LIST_YEARS);
  const [offCourses, setOffCourses] = useState<string[]>([]);
  const [fileName, setFileName] = useState("");
  const [sheet, setSheet] = useState<SheetRegdNos | null>(null);
  const [plan, setPlan] = useState<HostellerPlan | null>(null);
  const [view, setView] = useState<View>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"apply" | "undo" | null>(null);

  const fail = (err: unknown) => toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to complete the request." });

  const load = useCallback(async () => {
    try {
      const json = await call<{ groups: Group[]; runs: HostellerRun[] }>();
      setGroups(json.groups);
      setRuns(json.runs);
    } catch (err) {
      fail(err);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const courses = Array.from(new Set((groups ?? []).map((g) => g.course)));
  const tickedCourses = courses.filter((c) => !offCourses.includes(c));
  const shownGroups = (groups ?? []).filter((g) => years.includes(g.year) && tickedCourses.includes(g.course));
  const changes = plan ? changesOf(plan) : [];
  const toYes = changes.filter((c) => c.to);
  const toNo = changes.filter((c) => !c.to);
  const lastRun = runs.find((r) => !r.undone);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPlan(null); setSheet(null); setFileName(file.name);
    setBusy(true);
    try {
      const lower = file.name.toLowerCase();
      if (!lower.endsWith(".xlsx") && !lower.endsWith(".csv")) throw new Error("Upload an .xlsx or .csv file.");
      const sheets = lower.endsWith(".csv")
        ? [{ name: file.name, rows: parseCSV(await readFileAsText(file)) }]
        : await parseExcelWorkbook(file);
      const read = extractRegdNos(sheets);
      if (read.rolls.length === 0) throw new Error('Unable to find a "Regd. No" column with values in that file.');
      setSheet(read);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function preview() {
    if (!sheet) return;
    setBusy(true);
    try {
      const json = await post<{ plan: HostellerPlan }>({ action: "preview", rolls: sheet.rolls, years, courses: tickedCourses });
      setPlan(json.plan);
      setView("all"); setSearch(""); setPage(0);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!sheet || !plan) return;
    setBusy(true);
    try {
      const json = await post<{ updated: number }>({
        action: "apply", rolls: sheet.rolls, years, courses: tickedCourses, fileName,
        expected: { toYes: toYes.length, toNo: toNo.length },
      });
      toast({ variant: "success", title: `${json.updated} student${json.updated === 1 ? "" : "s"} updated.` });
      setPlan(null);
    } catch (err) {
      fail(err);
    } finally {
      setConfirm(null);
      await load();
      setBusy(false);
    }
  }

  async function undo() {
    if (!lastRun) return;
    setBusy(true);
    try {
      const json = await post<{ restored: number; skipped: number }>({ action: "undo", runId: lastRun.id });
      toast({ variant: "success", title: `${json.restored} record${json.restored === 1 ? "" : "s"} restored.`, ...(json.skipped ? { description: `${json.skipped} changed since the run and left as they are.` } : {}) });
      setPlan(null);
    } catch (err) {
      fail(err);
    } finally {
      setConfirm(null);
      await load();
      setBusy(false);
    }
  }

  function downloadPreview() {
    if (!plan) return;
    downloadCSV(
      toCSV([
        ["Regd. No", "Name", "Class", "Current Hosteller", "File Data", "Final", "Note"],
        ...plan.rows.map((r) => [r.roll, r.name, r.classLabel, yn(r.from), yn(r.to), yn(r.to), r.from === r.to ? "No change" : "Updated"]),
        ...plan.unmatched.map((u) => [u.roll, "", "", "", "Yes", "", u.detail]),
        ...plan.noRoll.map((n) => ["", n.name, n.classLabel, "", "", "", "No Regd. No - left as it is"]),
      ]),
      "hosteller-list-preview.csv"
    );
  }

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const tick = (key: string, label: string, checked: boolean, onChange: () => void) => (
    <label key={key} className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="h-4 w-4" checked={checked} disabled={busy} onChange={() => { setPlan(null); onChange(); }} />
      {label}
    </label>
  );

  const query = search.trim().toLowerCase();
  const matches = (...cells: string[]) => !query || cells.some((c) => c.toLowerCase().includes(query));
  const isList = view === "unmatched" || view === "noRoll";
  const students = !plan || isList ? [] : plan.rows.filter((r) =>
    (view === "all" || (view === "update") === (r.from !== r.to)) && matches(r.roll, r.name));
  const others: string[][] = !plan || !isList ? [] : (view === "unmatched"
    ? plan.unmatched.map((u) => [u.roll, u.detail])
    : plan.noRoll.map((n) => [n.name, n.classLabel])).filter((r) => matches(...r));
  const total = isList ? others.length : students.length;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const from = Math.min(page, pages - 1) * PAGE;
  const head = view === "unmatched" ? ["Regd. No", "Reason"] : view === "noRoll" ? ["Name", "Class"] : ["Regd. No", "Name", "Current Hosteller", "File Data", "Final"];
  const chip = (key: View, label: string, n: number) => (
    <button key={key} type="button" onClick={() => { setView(key); setPage(0); }}
      className={`rounded-full border px-3 py-1 text-xs font-medium ${view === key ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>
      {label} ({n})
    </button>
  );

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="Hosteller List"
        description="Upload the final list of hostellers. In the ticked courses and years, students in the list are saved as Hosteller and all other students as Day Scholar."
      />

      {!groups ? (
        <Loader2 className="h-5 w-5 animate-spin" />
      ) : (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="flex flex-wrap gap-4">
              <span className="text-sm font-medium">Years</span>
              {HOSTELLER_LIST_YEARS.map((y) => tick(`y${y}`, `Year ${y}`, years.includes(y), () => setYears((v) => toggle(v, y).sort())))}
            </div>
            <div className="flex flex-wrap gap-4">
              <span className="text-sm font-medium">Courses</span>
              {courses.map((c) => tick(c, c, !offCourses.includes(c), () => setOffCourses((v) => toggle(v, c))))}
            </div>
            <div className="overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted text-left">
                  <tr>{["Course", "Year", "Students", "Hostellers", "Day Scholars", "Not Set"].map((h) => <th key={h} className="p-2">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {shownGroups.map((g) => (
                    <tr key={`${g.course}|${g.year}`} className="border-t">
                      <td className="p-2">{g.course}</td><td className="p-2">{g.year}</td><td className="p-2">{g.students}</td>
                      <td className="p-2">{g.hostellers}</td><td className="p-2">{g.dayScholars}</td><td className="p-2">{g.notSet}</td>
                    </tr>
                  ))}
                  {shownGroups.length === 0 && <tr><td className="p-3 text-muted-foreground" colSpan={6}>No students in the ticked courses and years.</td></tr>}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex">
                <input type="file" accept=".xlsx,.csv" className="hidden" onChange={handleFile} disabled={busy} />
                <span className="inline-flex h-10 cursor-pointer items-center rounded-md border px-4 text-sm font-medium">
                  <Upload className="mr-1 h-4 w-4" />Upload Hosteller List
                </span>
              </label>
              <Button onClick={preview} disabled={busy || !sheet || years.length === 0 || tickedCourses.length === 0}>Preview Changes</Button>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            </div>
            {sheet && (
              <p className="text-sm text-muted-foreground">
                {fileName}: {sheet.read.map((s) => `${s.name} (${s.count})`).join(", ")}
                {sheet.skipped.length > 0 && <span className="text-red-700">. Not read, no Regd. No column: {sheet.skipped.join(", ")}</span>}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {plan && (
        <Card>
          <CardContent className="space-y-4 pt-6">
            {plan.blocked.length > 0 && (
              <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">
                No student from the list is in {plan.blocked.map((b) => `${b.course} Year ${b.year}`).join(", ")}. Untick it, or add its students to the file, then preview again.
              </p>
            )}
            <div className="overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted text-left">
                  <tr>{["Course", "Year", "Students", "In List", "Change to Yes", "Change to No", "No Change", "No Regd. No"].map((h) => <th key={h} className="p-2">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {plan.groups.map((g) => (
                    <tr key={`${g.course}|${g.year}`} className="border-t">
                      <td className="p-2">{g.course}</td><td className="p-2">{g.year}</td><td className="p-2">{g.students}</td><td className="p-2">{g.listed}</td>
                      <td className="p-2">{g.toYes}</td><td className="p-2">{g.toNo}</td><td className="p-2">{g.unchanged}</td><td className="p-2">{g.noRoll}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {chip("all", "All", plan.rows.length)}
              {chip("update", "To Be Updated", changes.length)}
              {chip("same", "No Change", plan.rows.length - changes.length)}
              {chip("unmatched", "Not Matched in File", plan.unmatched.length)}
              {chip("noRoll", "No Regd. No", plan.noRoll.length)}
              <Button variant="outline" size="sm" className="ml-auto" onClick={downloadPreview}><Download className="mr-1 h-4 w-4" />Download Preview</Button>
            </div>
            <Input className="max-w-xs" placeholder="Search by Regd. No or name" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
            <div className="max-h-[50vh] overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted text-left"><tr>{head.map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead>
                <tbody>
                  {students.slice(from, from + PAGE).map((r) => (
                    <tr key={r.studentId} className="border-t">
                      <td className="p-2 font-mono">{r.roll}</td>
                      <td className="p-2">{r.name}<div className="text-xs text-muted-foreground">{r.classLabel}</div></td>
                      <td className="p-2">{yn(r.from)}</td>
                      <td className="p-2">{yn(r.to)}</td>
                      <td className="p-2">
                        <span className={`rounded px-2 py-0.5 text-xs font-medium ${r.from === r.to ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}>{yn(r.to)}</span>
                      </td>
                    </tr>
                  ))}
                  {others.slice(from, from + PAGE).map((r, i) => (
                    <tr key={i} className="border-t">{r.map((c, n) => <td key={n} className="p-2">{c}</td>)}</tr>
                  ))}
                  {total === 0 && <tr><td className="p-3 text-muted-foreground" colSpan={head.length}>None.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              {!isList && <span>Green: no change. Red: will be updated to this value.</span>}
              <span className="ml-auto">{total === 0 ? 0 : from + 1}-{Math.min(from + PAGE, total)} of {total}</span>
              <Button variant="outline" size="sm" disabled={from === 0} onClick={() => setPage(from / PAGE - 1)}>Previous</Button>
              <Button variant="outline" size="sm" disabled={from + PAGE >= total} onClick={() => setPage(from / PAGE + 1)}>Next</Button>
            </div>

            <div className="flex justify-end">
              <Button onClick={() => setConfirm("apply")} disabled={busy || plan.blocked.length > 0 || changes.length === 0}>
                {changes.length === 0 ? "Nothing to Update" : `Update ${changes.length} Students`}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {lastRun && (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-3 pt-6 text-sm">
            <span>
              Last update: {formatDateTime(new Date(lastRun.appliedAt))} by {lastRun.performedByName} ({lastRun.toYes} to Yes, {lastRun.toNo} to No{lastRun.fileName ? `, ${lastRun.fileName}` : ""})
            </span>
            <Button variant="outline" size="sm" className="ml-auto" disabled={busy} onClick={() => setConfirm("undo")}>Undo Last Update</Button>
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={confirm === "apply"} onOpenChange={(o) => !o && setConfirm(null)} loading={busy}
        title="Update Hosteller Status"
        description={`${toYes.length} students will be saved as Hosteller and ${toNo.length} as Day Scholar.`}
        confirmLabel="Update" onConfirm={apply}
      />
      <ConfirmDialog
        open={confirm === "undo"} onOpenChange={(o) => !o && setConfirm(null)} loading={busy}
        title="Undo Last Update"
        description="The Hosteller values changed by the last update will be restored. Records edited since then stay as they are."
        confirmLabel="Undo" variant="destructive" onConfirm={undo}
      />
    </div>
  );
}
