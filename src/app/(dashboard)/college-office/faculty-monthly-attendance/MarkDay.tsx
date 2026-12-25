"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { filterStaff, inView, StaffFilterRow, type StaffFilters, type StaffView } from "./filters";
import { useToast } from "@/hooks/useToast";
import type { DayRow, UploadResult } from "@/lib/faculty/monthlyUpload";
import { MONTHLY_CODES } from "@/lib/faculty/monthlyUploadSheet";
import { isLeaveCode, type RecordMode } from "./leaveEntries";
import { formatDMY } from "@/lib/utils";

// One day. Attendance: tick who was present; untick to say absent or the kind of leave. Leave: pick the kind of leave,
// and only the people changed are saved. Only that day is changed.

const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const AWAY = [...MONTHLY_CODES.filter((c) => !["P", "H"].includes(c.code)).map((c) => c.code), "SL/2", "EL/2", "OD/2"];
const LABEL: Record<string, string> = { A: "Absent", HD: "Half Day", CL: "CL", SL: "SL", EL: "EL", OD: "On Duty", "CL/2": "Half Day CL", "SL/2": "Half Day SL", "EL/2": "Half Day EL", "OD/2": "Half Day On Duty" };

export function MarkDay({ mode, view, filters, onFilters }: { mode: RecordMode; view: StaffView; filters: StaffFilters; onFilters: (f: StaffFilters) => void }) {
  const { toast } = useToast();
  const [date, setDate] = useState(todayIST);
  const [rows, setRows] = useState<DayRow[] | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const leaveMode = mode === "leave";
  const [error, setError] = useState("");
  const [failed, setFailed] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (d: string) => {
    setRows(null); setError("");
    try {
      const res = await fetch(`/api/college/faculty-monthly-attendance?date=${d}`, { cache: "no-store" });
      const body = (await res.json()) as { rows?: DayRow[]; error?: string };
      if (!res.ok || !body.rows) throw new Error(body.error ?? "Unable to load the staff.");
      // Nothing recorded yet starts ticked (Present).
      setCodes(Object.fromEntries(body.rows.filter((r) => !r.locked).map((r) => [r.employeeId, r.code || "P"])));
      setRows(body.rows);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load the staff."); }
  }, []);

  useEffect(() => { if (date) void load(date); }, [date, load]);

  // Saving marks only the people the filters show.
  const people = inView(rows ?? [], view);
  const shown = filterStaff(people, filters);
  const open = shown.filter((r) => !r.locked);
  const present = open.filter((r) => codes[r.employeeId] === "P").length;
  const before = (r: DayRow) => r.code || "P";
  // Leave saves only what was changed, so an Absent or Half Day already recorded is left as it is.
  const toSave = leaveMode ? open.filter((r) => codes[r.employeeId] !== before(r)) : open;
  const set = (id: string, code: string) => setCodes((c) => ({ ...c, [id]: code }));
  const setShown = (code: string) => setCodes((c) => ({ ...c, ...Object.fromEntries(shown.filter((r) => !r.locked).map((r) => [r.employeeId, code])) }));

  async function save() {
    setSaving(true); setError(""); setFailed([]);
    try {
      const res = await fetch("/api/college/faculty-monthly-attendance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, marks: toSave.map((r) => ({ employeeId: r.employeeId, code: codes[r.employeeId] })) }),
      });
      const body = (await res.json()) as UploadResult & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `Unable to save the ${mode}.`);
      setFailed(body.failed.map((f) => `${f.employeeId}: ${f.error}`));
      toast({ variant: "success", title: leaveMode ? "Leave saved." : "Attendance saved.", description: `${body.people.length} staff marked for ${formatDMY(date)}.` });
      await load(date);
    } catch (e) { setError(e instanceof Error ? e.message : `Unable to save the ${mode}.`); }
    finally { setSaving(false); }
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Day Wise {leaveMode ? "Leave" : "Attendance"}</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="day">Date</Label>
            <Input id="day" type="date" className="w-44" value={date} max={todayIST()} onChange={(e) => { setDate(e.target.value); setFailed([]); }} />
          </div>
          {!leaveMode && (
            <>
              <Button variant="outline" disabled={!open.length} onClick={() => setShown("P")}>Tick All</Button>
              <Button variant="outline" disabled={!open.length} onClick={() => setShown("A")}>Untick All</Button>
            </>
          )}
        </div>

        {!!people.length && <StaffFilterRow people={people} filters={filters} onChange={onFilters} />}
        {error && <p className="text-destructive">{error}</p>}
        {!!failed.length && <ul className="space-y-1 text-destructive">{failed.map((f) => <li key={f}>{f}</li>)}</ul>}
        {!rows && !error && <p className="text-muted-foreground">Loading...</p>}
        {rows && !people.length && <p className="text-muted-foreground">No staff to mark in {view.title}.</p>}

        {!!shown.length && (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  {(leaveMode ? ["Employee ID", "Name", "Department", "Leave"] : ["Present", "Employee ID", "Name", "Department", "If Not Present"]).map((h) => <th key={h} className="p-2 font-medium">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y">
                {shown.map((r) => {
                  const code = codes[r.employeeId];
                  return (
                    <tr key={r.employeeId}>
                      {!leaveMode && (
                        <td className="p-2">
                          <input type="checkbox" className="h-4 w-4 accent-primary" aria-label={`${r.name} present`} disabled={!!r.locked} checked={code === "P"} onChange={(e) => set(r.employeeId, e.target.checked ? "P" : "A")} />
                        </td>
                      )}
                      <td className="p-2">{r.employeeId}</td>
                      <td className="p-2">{r.name}{r.note && <span className="block text-xs text-muted-foreground">{r.note}</span>}</td>
                      <td className="p-2">{r.department}</td>
                      <td className="p-2">
                        {r.locked ? <span className="text-muted-foreground">{r.locked}</span> : leaveMode ? (
                          // "No Leave" puts back what was there, or Present when a saved leave is being cancelled.
                          <select aria-label={`${r.name} leave`} className="h-9 rounded-md border bg-background px-2" value={isLeaveCode(code) ? code : ""} onChange={(e) => set(r.employeeId, e.target.value || (isLeaveCode(before(r)) ? "P" : before(r)))}>
                            <option value="">{!isLeaveCode(before(r)) && before(r) !== "P" ? `No Leave (${LABEL[before(r)] ?? before(r)})` : "No Leave"}</option>
                            {AWAY.filter(isLeaveCode).map((c) => <option key={c} value={c}>{LABEL[c] ?? c}</option>)}
                          </select>
                        ) : code === "P" ? <span className="text-muted-foreground">-</span> : (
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
            <Button loading={saving} disabled={!toSave.length} onClick={() => void save()}>Save {leaveMode ? "Leave" : "Attendance"}</Button>
            <p className="text-muted-foreground">{leaveMode ? `${toSave.length} changed.` : `${present} present, ${open.length - present} not present.`}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
