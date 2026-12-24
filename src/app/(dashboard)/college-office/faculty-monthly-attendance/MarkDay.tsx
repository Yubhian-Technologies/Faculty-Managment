"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/useToast";
import type { DayRow, UploadResult } from "@/lib/faculty/monthlyUpload";
import { MONTHLY_CODES } from "@/lib/faculty/monthlyUploadSheet";
import { formatDMY } from "@/lib/utils";

// Tick who was present on one day; untick to say absent or the kind of leave. Only that day is changed.

const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const AWAY = [...MONTHLY_CODES.filter((c) => !["P", "H"].includes(c.code)).map((c) => c.code), "SL/2", "EL/2", "OD/2"];
const LABEL: Record<string, string> = { A: "Absent", HD: "Half Day", CL: "CL", SL: "SL", EL: "EL", OD: "On Duty", "CL/2": "Half Day CL", "SL/2": "Half Day SL", "EL/2": "Half Day EL", "OD/2": "Half Day On Duty" };

export function MarkDay() {
  const { toast } = useToast();
  const [date, setDate] = useState(todayIST);
  const [rows, setRows] = useState<DayRow[] | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [failed, setFailed] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (d: string) => {
    setRows(null); setError("");
    try {
      const res = await fetch(`/api/college/faculty-monthly-attendance?date=${d}`, { cache: "no-store" });
      const body = (await res.json()) as { rows?: DayRow[]; error?: string };
      if (!res.ok || !body.rows) throw new Error(body.error ?? "Unable to load the faculty.");
      // Nothing recorded yet starts ticked (Present).
      setCodes(Object.fromEntries(body.rows.filter((r) => !r.locked).map((r) => [r.employeeId, r.code || "P"])));
      setRows(body.rows);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load the faculty."); }
  }, []);

  useEffect(() => { if (date) void load(date); }, [date, load]);

  const open = (rows ?? []).filter((r) => !r.locked);
  const present = open.filter((r) => codes[r.employeeId] === "P").length;
  const term = search.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => !term || `${r.name} ${r.employeeId} ${r.department}`.toLowerCase().includes(term));
  const set = (id: string, code: string) => setCodes((c) => ({ ...c, [id]: code }));
  const setShown = (code: string) => setCodes((c) => ({ ...c, ...Object.fromEntries(shown.filter((r) => !r.locked).map((r) => [r.employeeId, code])) }));

  async function save() {
    setSaving(true); setError(""); setFailed([]);
    try {
      const res = await fetch("/api/college/faculty-monthly-attendance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, marks: open.map((r) => ({ employeeId: r.employeeId, code: codes[r.employeeId] })) }),
      });
      const body = (await res.json()) as UploadResult & { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Unable to save the attendance.");
      setFailed(body.failed.map((f) => `${f.employeeId}: ${f.error}`));
      toast({ variant: "success", title: "Attendance saved.", description: `${body.people.length} faculty marked for ${formatDMY(date)}.` });
      await load(date);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save the attendance."); }
    finally { setSaving(false); }
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Mark a Day</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="day">Date</Label>
            <Input id="day" type="date" className="w-44" value={date} max={todayIST()} onChange={(e) => { setDate(e.target.value); setFailed([]); }} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="day-search">Search</Label>
            <Input id="day-search" className="w-64" placeholder="Name, Employee ID or department" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Button variant="outline" disabled={!open.length} onClick={() => setShown("P")}>Tick All</Button>
          <Button variant="outline" disabled={!open.length} onClick={() => setShown("A")}>Untick All</Button>
        </div>

        {error && <p className="text-destructive">{error}</p>}
        {!!failed.length && <ul className="space-y-1 text-destructive">{failed.map((f) => <li key={f}>{f}</li>)}</ul>}
        {!rows && !error && <p className="text-muted-foreground">Loading...</p>}
        {rows && !rows.length && <p className="text-muted-foreground">No faculty are in Faculty - College or Faculty - Admin.</p>}

        {!!shown.length && (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  {["Present", "Employee ID", "Name", "Department", "If Not Present"].map((h) => <th key={h} className="p-2 font-medium">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y">
                {shown.map((r) => {
                  const code = codes[r.employeeId];
                  return (
                    <tr key={r.employeeId}>
                      <td className="p-2">
                        <input type="checkbox" className="h-4 w-4 accent-primary" aria-label={`${r.name} present`} disabled={!!r.locked} checked={code === "P"} onChange={(e) => set(r.employeeId, e.target.checked ? "P" : "A")} />
                      </td>
                      <td className="p-2">{r.employeeId}</td>
                      <td className="p-2">{r.name}{r.note && <span className="block text-xs text-muted-foreground">{r.note}</span>}</td>
                      <td className="p-2">{r.department}</td>
                      <td className="p-2">
                        {r.locked ? <span className="text-muted-foreground">{r.locked}</span> : code === "P" ? <span className="text-muted-foreground">-</span> : (
                          <select aria-label={`${r.name} status`} className="h-9 rounded-md border bg-background px-2" value={code} onChange={(e) => set(r.employeeId, e.target.value)}>
                            {AWAY.map((c) => <option key={c} value={c}>{LABEL[c] ?? c}</option>)}
                          </select>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!!open.length && (
          <div className="flex flex-wrap items-center gap-3">
            <Button loading={saving} onClick={() => void save()}>Save Attendance</Button>
            <p className="text-muted-foreground">{present} present, {open.length - present} not present.</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
