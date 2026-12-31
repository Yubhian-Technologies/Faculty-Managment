"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { EventLocation } from "@/lib/studentPermissions/types";
import { classKeyOf, loadCalendar, type PermissionRequestView } from "./api";
import { EventLocationChoice, GuidePicker } from "./eventFields";
import { dmy } from "@/lib/utils";

// The fields the manage actions add to the action dialog: the keep / remove choice on a revoke, and the editable details.

const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Has the permission already covered a day up to today? Then a revoke must say what happens to that attendance. */
export const needsPastChoice = (r: PermissionRequestView) => r.payload.coverageDates.some((d) => d <= todayIST());

export function RevokeChoice({ value, onChange }: { value: "KEEP" | "REMOVE" | ""; onChange: (v: "KEEP" | "REMOVE") => void }) {
  const options = [
    { id: "KEEP" as const, title: "Keep Past Attendance", hint: "Days and periods already covered stay On Duty." },
    { id: "REMOVE" as const, title: "Remove Past Attendance", hint: "The permission never counted: earlier marks return to what they were (Absent if never marked)." },
  ];
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-sm font-medium">Attendance already recorded</legend>
      {options.map((o) => (
        <label key={o.id} className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors ${value === o.id ? "border-primary bg-primary/10" : "hover:bg-muted/50"}`}>
          <input type="radio" name="past-attendance" className="mt-0.5 h-4 w-4 shrink-0" checked={value === o.id} onChange={() => onChange(o.id)} />
          <span className="space-y-0.5">
            <span className="block font-medium text-foreground">{o.title}</span>
            <span className="block text-muted-foreground">{o.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export interface EditValues { title: string; description: string; venue: string; fromDate: string; toDate: string; periods: string; eventLocation: EventLocation | ""; guideUid: string; guideName: string }

const periodsText = (p: "ALL" | number[]) => (p === "ALL" ? "All" : p.join(", "));

export const editValuesOf = (r: PermissionRequestView): EditValues => ({
  title: r.payload.title, description: r.payload.description, venue: r.payload.venue ?? "",
  fromDate: r.payload.fromDate, toDate: r.payload.toDate, periods: periodsText(r.payload.periods),
  eventLocation: r.payload.eventLocation ?? "", guideUid: r.payload.guideUid ?? "", guideName: r.payload.guideName ?? "",
});

/** "All" or "1, 2, 3" -> what the API expects; anything else is sent as typed so the server refuses it. */
function parsePeriods(text: string): "ALL" | number[] | string {
  const t = text.trim();
  if (/^all$/i.test(t)) return "ALL";
  const parts = t.split(/[,\s]+/).filter(Boolean).map(Number);
  return parts.length && parts.every((n) => Number.isInteger(n)) ? parts : t;
}

/** Only what differs from the request, so an untouched field is never sent (and dates stay locked once approved). */
export function changedValues(r: PermissionRequestView, v: EditValues): Record<string, unknown> {
  const before = editValuesOf(r);
  const out: Record<string, unknown> = {};
  for (const k of ["title", "description", "venue", "fromDate", "toDate", "eventLocation", "guideUid"] as const) if (v[k] !== before[k]) out[k] = v[k];
  if (v.periods !== before.periods) out.periods = parsePeriods(v.periods);
  return out;
}

/** All periods, or the ones ticked. The value stays the text `changedValues` reads: "All" or "1, 2, 3". */
function PeriodChoice({ value, disabled, onChange }: { value: string; disabled: boolean; onChange: (v: string) => void }) {
  const all = /^all$/i.test(value.trim());
  const chosen = all ? [] : value.split(/[,\s]+/).filter(Boolean).map(Number);
  const numbers = Array.from({ length: Math.max(8, ...chosen) }, (_, i) => i + 1);
  const toggle = (n: number) => {
    const next = chosen.includes(n) ? chosen.filter((x) => x !== n) : [...chosen, n].sort((a, b) => a - b);
    onChange(next.join(", "));
  };
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium">Periods</legend>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant={all ? "default" : "outline"} aria-pressed={all} onClick={() => onChange("All")}>All Periods</Button>
        {numbers.map((n) => (
          <Button key={n} type="button" size="sm" variant={chosen.includes(n) ? "default" : "outline"} aria-pressed={chosen.includes(n)} aria-label={`Period ${n}`} className="min-w-9 tabular-nums" onClick={() => toggle(n)}>{n}</Button>
        ))}
      </div>
    </fieldset>
  );
}

export function EditFields({ request, value, onChange }: { request: PermissionRequestView; value: EditValues; onChange: (v: EditValues) => void }) {
  const locked = request.status !== "PENDING";
  const set = (k: keyof EditValues) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  const classes = locked ? "" : classKeyOf(request.payload.students);
  const { data: calendar } = useQuery({ queryKey: ["student-permissions", "calendar", classes], queryFn: () => loadCalendar(classes), enabled: !!classes });
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="edit-title">Title</Label>
        <Input id="edit-title" value={value.title} maxLength={120} onChange={set("title")} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="edit-description">Reason</Label>
        <Textarea id="edit-description" rows={3} maxLength={2000} value={value.description} onChange={set("description")} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="edit-venue">Place</Label>
        <Input id="edit-venue" value={value.venue} maxLength={200} onChange={set("venue")} />
      </div>
      <EventLocationChoice value={value.eventLocation} disabled={locked} onChange={(v) => onChange({ ...value, eventLocation: v })} />
      <GuidePicker value={value.guideUid ? { uid: value.guideUid, name: value.guideName } : null} onChange={(g) => onChange({ ...value, guideUid: g?.uid ?? "", guideName: g?.name ?? "" })} />
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="edit-from">From</Label>
          <Input id="edit-from" type="date" disabled={locked} value={value.fromDate} min={calendar?.from} max={value.toDate || calendar?.to} onChange={set("fromDate")} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="edit-to">To</Label>
          <Input id="edit-to" type="date" disabled={locked} value={value.toDate} min={value.fromDate || calendar?.from} max={calendar?.to} onChange={set("toDate")} />
        </div>
      </div>
      <PeriodChoice value={value.periods} disabled={locked} onChange={(periods) => onChange({ ...value, periods })} />
      {calendar && <p className="text-xs text-muted-foreground">Dates within the academic calendar: {dmy(calendar.from)} to {dmy(calendar.to)}.</p>}
      {request.payload.periodsByDate && !locked && <p className="text-xs text-muted-foreground">This request sets periods per day. Changing the periods here replaces them on every day.</p>}
      {locked && <p className="text-xs text-muted-foreground">Dates and periods cannot be changed after approval. Revoke and raise a new request.</p>}
    </div>
  );
}
