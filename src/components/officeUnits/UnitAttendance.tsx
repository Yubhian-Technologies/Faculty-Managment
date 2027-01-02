"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Avatar } from "@/components/shared/Avatar";
import { EmptyState } from "@/components/shared/EmptyState";
import { ErrorState } from "@/components/shared/ErrorState";
import { RegularizationInbox } from "@/components/attendance/regularization/RegularizationInbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { downloadTableXlsx } from "@/lib/attendance/tableExport";
import { istDateKey } from "@/lib/attendance/istTime";
import { dmy } from "@/lib/utils";
import type { UnitDayRow, UnitStaffMonthRow } from "@/lib/officeUnits/attendance";

type View = "daily" | "monthly" | "missed";

const STATUS: Record<string, string> = {
  PRESENT: "Present", ABSENT: "Absent", HALF_DAY: "Half Day", ON_LEAVE: "On Leave", ON_DUTY: "On Duty",
  HOLIDAY: "Holiday", NOT_CHECKED_IN: "Not Checked In", NOT_CHECKED_OUT: "Not Checked Out",
};
const statusLabel = (s: string) => STATUS[s] ?? (s || "No Record");

const MONTH_COLUMNS: [keyof UnitStaffMonthRow, string][] = [
  ["totalDays", "Days"], ["present", "Present"], ["halfDay", "Half Day"], ["onLeave", "Leave"],
  ["onDuty", "On Duty"], ["absent", "Absent"], ["pending", "Pending"], ["lateArrivals", "Late"],
];

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "Unable to load the attendance.");
  return json;
}

// The unit head's attendance tools: a day (with Correct Attendance), a month (with Excel) and the missed check-ins.
export function UnitAttendance({ initialView }: { initialView?: string | null }) {
  const [view, setView] = useState<View>(initialView === "missed" || initialView === "monthly" ? initialView : "daily");
  return (
    <div className="space-y-4">
      <SegmentedTabs value={view} onChange={(k) => setView(k as View)} options={[{ key: "daily", label: "Daily" }, { key: "monthly", label: "Monthly Report" }, { key: "missed", label: "Missed Check-Ins" }]} />
      {view === "daily" && <Daily />}
      {view === "monthly" && <Monthly />}
      {view === "missed" && <RegularizationInbox officeUnit />}
    </div>
  );
}

function LoadState({ loading, error, retry }: { loading: boolean; error: Error | null; retry: () => void }) {
  if (loading) return <div className="h-32 animate-pulse rounded-lg border bg-muted/40" />;
  if (error) return <ErrorState title={error.message} onRetry={retry} />;
  return null;
}

function Daily() {
  const today = istDateKey(new Date());
  const [date, setDate] = useState(today);
  const [editing, setEditing] = useState<UnitDayRow | null>(null);
  const valid = date.length === 10;
  const q = useQuery({ queryKey: ["office-unit-day", date], enabled: valid, queryFn: () => getJson<{ rows: UnitDayRow[] }>(`/api/college/office-units/attendance?date=${date}`) });
  const rows = q.data?.rows ?? [];

  return (
    <div className="space-y-4">
      <div className="w-48 space-y-2">
        <Label htmlFor="unit-date">Date</Label>
        <Input id="unit-date" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
      </div>
      <LoadState loading={valid && q.isLoading} error={q.error} retry={() => void q.refetch()} />
      {q.data && rows.length === 0 && <EmptyState art="team" title="No Staff in Your Unit" description="Staff added to your unit appear here." />}
      {rows.length > 0 && (
        <ul className="divide-y rounded-lg border bg-card">
          {rows.map((r) => (
            <li key={r.uid} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar name={r.name} size="sm" />
                <div className="min-w-0">
                  <p className="font-medium text-foreground">{r.name}</p>
                  <p className="text-sm text-muted-foreground">{r.designation || r.unit}</p>
                </div>
              </div>
              <div className="flex items-center gap-4">
                <p className="text-right text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">{statusLabel(r.status)}</span>
                  <br />
                  {r.checkIn || r.checkOut ? `${r.checkIn ?? "-"} to ${r.checkOut ?? "-"}` : "No times"}
                </p>
                <Button size="sm" variant="outline" aria-label={`Correct attendance of ${r.name}`} onClick={() => setEditing(r)}>Correct</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && <CorrectDialog row={editing} date={date} onClose={() => setEditing(null)} onSaved={() => void q.refetch()} />}
    </div>
  );
}

function CorrectDialog({ row, date, onClose, onSaved }: { row: UnitDayRow; date: string; onClose: () => void; onSaved: () => void }) {
  const [checkIn, setCheckIn] = useState(row.checkIn ?? "");
  const [checkOut, setCheckOut] = useState(row.checkOut ?? "");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      // Only a changed time is sent: an unchanged check-in must not be re-judged.
      const res = await fetch("/api/college/office-units/attendance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uid: row.uid, date, reason: reason.trim(), ...(checkIn !== (row.checkIn ?? "") ? { checkIn } : {}), ...(checkOut !== (row.checkOut ?? "") ? { checkOut } : {}) }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: json.error ?? "Unable to save the attendance." }); return; }
      toast({ variant: "success", title: "Attendance corrected." });
      onSaved();
      onClose();
    } catch {
      toast({ variant: "destructive", title: "Unable to save the attendance." });
    } finally { setSaving(false); }
  }

  const changed = (checkIn && checkIn !== (row.checkIn ?? "")) || (checkOut && checkOut !== (row.checkOut ?? ""));
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Correct Attendance: {row.name}, {dmy(date)}</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="correct-in">Check-In</Label>
            <Input id="correct-in" type="time" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="correct-out">Check-Out</Label>
            <Input id="correct-out" type="time" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="correct-reason">Reason</Label>
          <Textarea id="correct-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={() => void save()} disabled={saving || !changed || !reason.trim()}>{saving ? "Saving..." : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Monthly() {
  const [month, setMonth] = useState(istDateKey(new Date()).slice(0, 7));
  const q = useQuery({ queryKey: ["office-unit-month", month], enabled: month.length === 7, queryFn: () => getJson<{ rows: UnitStaffMonthRow[] }>(`/api/college/office-units/attendance?month=${month}`) });
  const rows = q.data?.rows ?? [];
  const label = new Date(`${month || "2000-01"}-01T00:00:00+05:30`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  const cells = (r: UnitStaffMonthRow) => MONTH_COLUMNS.map(([key]) => Number(r[key] ?? 0));

  const download = () => downloadTableXlsx({
    title: "Unit Attendance", subtitle: label,
    headers: ["Name", "Unit", ...MONTH_COLUMNS.map(([, h]) => h)],
    rows: rows.map((r) => [r.facultyName, r.unit, ...cells(r)]),
  }, `unit-attendance-${month}.xlsx`).catch(() => toast({ variant: "destructive", title: "Unable to download the report." }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="w-48 space-y-2">
          <Label htmlFor="unit-month">Month</Label>
          <Input id="unit-month" type="month" value={month} max={istDateKey(new Date()).slice(0, 7)} onChange={(e) => setMonth(e.target.value)} />
        </div>
        <Button variant="outline" disabled={rows.length === 0} onClick={() => void download()}><Download className="mr-2 h-4 w-4" />Excel</Button>
      </div>
      <LoadState loading={month.length === 7 && q.isLoading} error={q.error} retry={() => void q.refetch()} />
      {q.data && rows.length === 0 && <EmptyState art="team" title="No Staff in Your Unit" description="Staff added to your unit appear here." />}
      {rows.length > 0 && (
        <>
        <ul className="divide-y rounded-lg border bg-card md:hidden">
          {rows.map((r) => (
            <li key={r.facultyId} className="space-y-2 p-4 text-sm">
              <p className="font-medium text-foreground">{r.facultyName}</p>
              <dl className="grid grid-cols-4 gap-2 text-center">
                {cells(r).map((v, i) => (
                  <div key={MONTH_COLUMNS[i][1]}><dt className="text-xs text-muted-foreground">{MONTH_COLUMNS[i][1]}</dt><dd className="tabular-nums">{v}</dd></div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto rounded-lg border bg-card md:block" role="region" aria-label="Monthly Attendance" tabIndex={0}>
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b bg-muted/40 text-left">
              <tr>
                <th className="p-3 font-medium">Name</th>
                {MONTH_COLUMNS.map(([, h]) => <th key={h} className="p-3 text-right font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.facultyId}>
                  <td className="p-3 font-medium text-foreground">{r.facultyName}</td>
                  {cells(r).map((v, i) => <td key={MONTH_COLUMNS[i][1]} className="p-3 text-right tabular-nums">{v}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
}
