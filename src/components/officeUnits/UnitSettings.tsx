"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { Avatar } from "@/components/shared/Avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "@/hooks/useToast";
import { unitLabelForHeadRole } from "@/lib/attendance/collegeStaffUnits";
import { COLLEGE_DAY, DEFAULT_OFFICE_APPROVER, ROSTER_DAYS, MAX_SHIFTS, MAX_SHIFT_NAME, OFFICE_APPROVER_LABELS, LIBRARY_MODULES, LIBRARY_MODULE_LABELS, type LibraryModule, shiftOfPerson, type OfficeApprover, type OfficeShift, type OfficeUnitConfig } from "@/lib/officeUnits/config";

// One office unit's settings, read only until Edit: who approves leave, the Unit Head, the shifts and the shift
// timetable (who works which, day by day). A Unit Head (canManage false) changes everything but who the head is.
const NONE = "__none__"; // Radix Select rejects ""
const SAME = "__same__"; // a timetable day that follows Every Day

interface Data { config: OfficeUnitConfig; head: { uid: string; name: string } | null; members: { uid: string; name: string; designation: string }[]; canManage: boolean }
interface Draft { approver: OfficeApprover; approverUid: string; headUid: string; shifts: OfficeShift[]; shiftOf: Record<string, string>; weekShiftOf: Record<string, Record<string, string>>; access: Record<string, LibraryModule[]> }

const cell = "border-b px-3 py-2 text-left align-top";

function Picker({ label, value, onChange, options, id }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; id?: string }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent className="max-h-80">
        {options.map(([v, text]) => <SelectItem key={v} value={v}>{text}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/** A unit's settings, members and head (shared by the settings tab and the Unit Head card). */
export function useUnitSettings(unit: string) {
  return useQuery({
    queryKey: ["office-unit-settings", unit],
    queryFn: async () => {
      const res = await fetch(`/api/college/office-units/config?unit=${encodeURIComponent(unit)}`);
      if (!res.ok) throw new Error("load");
      return (await res.json()) as Data;
    },
  });
}

export function UnitSettings({ unit }: { unit: string }) {
  const query = useUnitSettings(unit);
  const { user } = useAuth();
  const [draft, setDraft] = useState<Draft | null>(null); // null = viewing
  const [saving, setSaving] = useState(false);

  if (query.isError) return <p className="text-sm text-muted-foreground">Unable to load the unit settings.</p>;
  if (!query.data) return <div className="h-32 animate-pulse rounded-lg border bg-muted/40" />;
  const { config, head, members, canManage } = query.data;
  const shifts = config.shifts ?? [];
  const approver = config.approver ?? DEFAULT_OFFICE_APPROVER;
  const isLibrary = unit === unitLabelForHeadRole("LIBRARY");
  // The Library role has its own path, so its menu keeps Configs lit; everyone else opens the shared one.
  const shiftHref = (id: string) => isLibrary && user?.role === "LIBRARY"
    ? `/library/configs/shifts/${id}`
    : `/unit-approvals/shifts/${id}?unit=${encodeURIComponent(unit)}`;
  // Nobody listed = every module; the Unit Head always has all.
  const modulesOf = (access: OfficeUnitConfig["access"], uid: string): LibraryModule[] =>
    uid === head?.uid ? [...LIBRARY_MODULES] : access?.[uid] ?? [...LIBRARY_MODULES];

  // The shift a person works on a weekday; null = the college timings.
  const shiftOn = (uid: string, dayKey: string) => {
    const day = config.weekShiftOf?.[uid]?.[dayKey];
    return day === COLLEGE_DAY ? null : shifts.find((x) => x.id === day) ?? shiftOfPerson(config, uid) ?? null;
  };

  const edit = () => setDraft({ approver, approverUid: config.approverUid ?? NONE, headUid: config.headUid ?? NONE, shifts, shiftOf: config.shiftOf ?? {}, weekShiftOf: config.weekShiftOf ?? {}, access: config.access ?? {} });
  const setDay = (uid: string, day: string, value: string) => setDraft((d) => {
    if (!d) return d;
    const days = { ...d.weekShiftOf[uid] };
    if (value === SAME) delete days[day]; else days[day] = value;
    return { ...d, weekShiftOf: { ...d.weekShiftOf, [uid]: days } };
  });
  const setShift = (id: string, patch: Partial<OfficeShift>) => setDraft((d) => d && { ...d, shifts: d.shifts.map((s) => (s.id === id ? { ...s, ...patch } : s)) });

  async function save(d: Draft) {
    if (d.approver === "PERSON" && !members.some((m) => m.uid === d.approverUid)) {
      toast({ variant: "destructive", title: "Select the staff member who approves leave." });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/college/office-units/config", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unit, shifts: d.shifts, shiftOf: d.shiftOf, weekShiftOf: d.weekShiftOf, approver: d.approver, approverUid: d.approver === "PERSON" ? d.approverUid : "", ...(isLibrary ? { access: d.access } : {}), ...(canManage ? { headUid: d.headUid === NONE ? "" : d.headUid } : {}) }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save the unit settings." }); return; }
      await query.refetch();
      setDraft(null);
      toast({ variant: "success", title: "Unit settings saved." });
    } catch {
      toast({ variant: "destructive", title: "Unable to save the unit settings." });
    } finally { setSaving(false); }
  }

  if (!draft) {
    return (
      <section className="space-y-4 rounded-lg border bg-card p-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-foreground">{unit} Settings</h2>
          <Button variant="outline" size="sm" onClick={edit}><Pencil className="mr-1 h-4 w-4" />Edit</Button>
        </div>
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-muted-foreground">Leave Approved By</dt>
            <dd className="font-medium text-foreground">{approver === "PERSON" ? config.approverName ?? OFFICE_APPROVER_LABELS.PERSON : OFFICE_APPROVER_LABELS[approver]}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Unit Head</dt>
            <dd className="font-medium text-foreground">{head?.name ?? "Not selected"}</dd>
          </div>
        </dl>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground">Shifts</h3>
          {shifts.length === 0 && <p className="text-sm text-muted-foreground">No shifts yet. Staff follow the college timings.</p>}
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {shifts.map((s) => {
              const on = members.filter((m) => shiftOfPerson(config, m.uid)?.id === s.id || Object.values(config.weekShiftOf?.[m.uid] ?? {}).includes(s.id));
              return (
                <li key={s.id}>
                  <Link href={shiftHref(s.id)} className="group flex h-full flex-col gap-4 rounded-xl border bg-card p-4 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-muted-foreground">{s.name}</span>
                        <span className="block text-xl font-semibold tabular-nums text-foreground">{s.startTime} to {s.endTime}</span>
                        <span className="block text-xs text-muted-foreground">{s.graceMinutes} min grace</span>
                      </span>
                      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
                    </span>
                    <span className="mt-auto flex items-center gap-3 border-t pt-3">
                      {on.length > 0 && (
                        <span className="flex -space-x-2" aria-hidden="true">
                          {on.slice(0, 4).map((m) => <Avatar key={m.uid} name={m.name} size="sm" className="ring-card" />)}
                        </span>
                      )}
                      <span className="min-w-0 break-words text-sm text-muted-foreground">
                        {on.length === 0 ? "No staff yet" : on.length === 1 ? on[0].name : `${on.length} staff`}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground">Shift Timetable</h3>
          {members.length === 0 ? <p className="text-sm text-muted-foreground">No staff logins in this unit yet.</p> : (
            <>
            <ul className="divide-y rounded-lg border md:hidden">
              {members.map((m) => (
                <li key={m.uid} className="space-y-2 p-3 text-sm">
                  <p className="font-medium text-foreground">{m.name}{m.designation ? <span className="block text-xs font-normal text-muted-foreground">{m.designation}</span> : null}</p>
                  <dl className="space-y-1">
                    {ROSTER_DAYS.map((d) => {
                      const s = shiftOn(m.uid, d.key);
                      return (
                        <div key={d.key} className="flex justify-between gap-3">
                          <dt className="text-muted-foreground">{d.label}</dt>
                          <dd className="min-w-0 text-right">{s ? `${s.name}, ${s.startTime} to ${s.endTime}` : "College"}</dd>
                        </div>
                      );
                    })}
                  </dl>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto rounded-lg border md:block" role="region" aria-label="Shift Timetable" tabIndex={0}>
              <table className="w-full text-sm">
                <thead className="bg-muted/40">
                  <tr><th className={cell}>Staff</th>{ROSTER_DAYS.map((d) => <th key={d.key} className={cell}>{d.label}</th>)}</tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.uid}>
                      <th scope="row" className={`${cell} font-normal text-foreground`}>{m.name}{m.designation ? <span className="block text-xs text-muted-foreground">{m.designation}</span> : null}</th>
                      {ROSTER_DAYS.map((d) => {
                        const s = shiftOn(m.uid, d.key);
                        return (
                          <td key={d.key} className={`${cell} whitespace-nowrap`}>
                            {s ? <><span className="text-foreground">{s.name}</span><span className="block text-xs text-muted-foreground">{s.startTime} to {s.endTime}</span></> : <span className="text-muted-foreground">College</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
        {isLibrary && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-foreground">Library Access</h3>
            <ul className="divide-y rounded-lg border">
              {members.map((m) => (
                <li key={m.uid} className="grid gap-2 p-3 sm:grid-cols-2">
                  <p className="text-sm text-foreground">{m.name}{m.uid === head?.uid ? <span className="text-muted-foreground"> · Unit Head</span> : null}</p>
                  <p className="text-sm text-muted-foreground">{modulesOf(config.access, m.uid).map((k) => LIBRARY_MODULE_LABELS[k]).join(", ") || "No access"}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    );
  }

  // The same two pickers fill the table (wide screens) and the cards (phones).
  const named = (d: Draft) => d.shifts.map((s): [string, string] => [s.id, s.name || "Unnamed Shift"]);
  const has = (d: Draft, id: string | undefined) => d.shifts.some((s) => s.id === id);
  const everyDayPicker = (d: Draft, m: { uid: string; name: string }) => (
    <Picker label={`Every day shift of ${m.name}`} value={has(d, d.shiftOf[m.uid]) ? d.shiftOf[m.uid] : NONE}
      onChange={(v) => setDraft({ ...d, shiftOf: { ...d.shiftOf, [m.uid]: v === NONE ? "" : v } })}
      options={[[NONE, "College Timings"], ...named(d)]} />
  );
  const dayPicker = (d: Draft, m: { uid: string; name: string }, weekday: { key: string; label: string }) => {
    const day = d.weekShiftOf[m.uid]?.[weekday.key];
    return (
      <Picker label={`${weekday.label} shift of ${m.name}`} value={day === COLLEGE_DAY || has(d, day) ? day! : SAME}
        onChange={(v) => setDay(m.uid, weekday.key, v)}
        options={[[SAME, "Same"], ...named(d), [COLLEGE_DAY, "College Timings"]]} />
    );
  };

  return (
    <section className="space-y-6 rounded-lg border bg-card p-4">
      <h2 className="text-base font-semibold text-foreground">Edit {unit} Settings</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="unit-approver">Leave Approved By</Label>
          <Picker id="unit-approver" label="Leave Approved By" value={draft.approver} onChange={(v) => setDraft({ ...draft, approver: v as OfficeApprover })} options={Object.entries(OFFICE_APPROVER_LABELS)} />
          <p className="text-xs text-muted-foreground">Also decides short permissions. Requests already waiting do not move.</p>
        </div>
        {draft.approver === "PERSON" && (
          <div className="space-y-2">
            <Label htmlFor="unit-approver-person">Approver</Label>
            <Picker id="unit-approver-person" label="Approver" value={draft.approverUid} onChange={(v) => setDraft({ ...draft, approverUid: v })} options={[[NONE, "Not selected"], ...members.map((m): [string, string] => [m.uid, m.name])]} />
            <p className="text-xs text-muted-foreground">The Unit Head can decide too, and decides this person&apos;s own requests.</p>
          </div>
        )}
        {canManage && (
          <div className="space-y-2">
            <Label htmlFor="unit-head">Unit Head</Label>
            <Picker id="unit-head" label="Unit Head" value={draft.headUid} onChange={(v) => setDraft({ ...draft, headUid: v })} options={[[NONE, "Not selected"], ...members.map((m): [string, string] => [m.uid, m.name])]} />
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-foreground">Shifts</h3>
        {draft.shifts.map((s) => (
          <div key={s.id} className="grid gap-2 rounded-lg border p-4 sm:grid-cols-[2fr_1fr_1fr_1fr_auto] sm:items-end">
            <div className="space-y-2"><Label htmlFor={`n-${s.id}`}>Shift Name</Label><Input id={`n-${s.id}`} value={s.name} maxLength={MAX_SHIFT_NAME} onChange={(e) => setShift(s.id, { name: e.target.value })} /></div>
            <div className="space-y-2"><Label htmlFor={`s-${s.id}`}>Check In</Label><Input id={`s-${s.id}`} type="time" value={s.startTime} onChange={(e) => setShift(s.id, { startTime: e.target.value })} /></div>
            <div className="space-y-2"><Label htmlFor={`e-${s.id}`}>Check Out</Label><Input id={`e-${s.id}`} type="time" value={s.endTime} onChange={(e) => setShift(s.id, { endTime: e.target.value })} /></div>
            <div className="space-y-2"><Label htmlFor={`g-${s.id}`}>Grace Minutes</Label><Input id={`g-${s.id}`} type="number" min={0} max={120} value={s.graceMinutes} onChange={(e) => setShift(s.id, { graceMinutes: Number(e.target.value) })} /></div>
            <Button variant="outline" aria-label={`Remove ${s.name || "shift"}`} onClick={() => setDraft({ ...draft, shifts: draft.shifts.filter((x) => x.id !== s.id) })}><Trash2 className="h-4 w-4" /></Button>
          </div>
        ))}
        <Button variant="outline" size="sm" disabled={draft.shifts.length >= MAX_SHIFTS}
          onClick={() => setDraft({ ...draft, shifts: [...draft.shifts, { id: crypto.randomUUID(), name: "", startTime: "09:00", endTime: "17:00", graceMinutes: 5 }] })}>
          <Plus className="mr-1 h-4 w-4" />Add Shift
        </Button>
      </div>

      {draft.shifts.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground">Shift Timetable</h3>
          <p className="text-xs text-muted-foreground">Set each person&apos;s shift for every day, then change any single day. Check-in and check-out follow that day&apos;s shift.</p>
          <ul className="divide-y rounded-lg border md:hidden">
            {members.map((m) => (
              <li key={m.uid} className="space-y-3 p-3">
                <p className="text-sm font-medium text-foreground">{m.name}{m.designation ? <span className="block text-xs font-normal text-muted-foreground">{m.designation}</span> : null}</p>
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground" aria-hidden="true">Every Day</p>
                  {everyDayPicker(draft, m)}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {ROSTER_DAYS.map((d) => (
                    <div key={d.key} className="min-w-0 space-y-1">
                      <p className="text-xs text-muted-foreground" aria-hidden="true">{d.label}</p>
                      {dayPicker(draft, m, d)}
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-lg border md:block" role="region" aria-label="Shift Timetable" tabIndex={0}>
            <table className="w-full text-sm">
              <thead className="bg-muted/40">
                <tr><th className={cell}>Staff</th><th className={cell}>Every Day</th>{ROSTER_DAYS.map((d) => <th key={d.key} className={cell}>{d.label}</th>)}</tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.uid}>
                    <th scope="row" className={`${cell} font-normal text-foreground`}>{m.name}{m.designation ? <span className="block text-xs text-muted-foreground">{m.designation}</span> : null}</th>
                    <td className={`${cell} min-w-40`}>{everyDayPicker(draft, m)}</td>
                    {ROSTER_DAYS.map((d) => <td key={d.key} className={`${cell} min-w-32`}>{dayPicker(draft, m, d)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {isLibrary && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground">Library Access</h3>
          <ul className="divide-y rounded-lg border">
            {members.map((m) => (
              <li key={m.uid} className="grid gap-2 p-3 sm:grid-cols-2 sm:items-center">
                <p className="text-sm text-foreground">{m.name}{m.uid === head?.uid ? <span className="text-muted-foreground"> · Unit Head</span> : null}</p>
                <div className="flex flex-wrap gap-4">
                  {LIBRARY_MODULES.map((k) => (
                    <label key={k} className="flex min-h-8 items-center gap-2 text-sm text-foreground">
                      <Checkbox checked={modulesOf(draft.access, m.uid).includes(k)} disabled={m.uid === head?.uid}
                        onCheckedChange={(on) => setDraft({ ...draft, access: { ...draft.access, [m.uid]: LIBRARY_MODULES.filter((x) => (x === k ? on === true : modulesOf(draft.access, m.uid).includes(x))) } })} />
                      {LIBRARY_MODULE_LABELS[k]}
                    </label>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button onClick={() => void save(draft)} loading={saving}>Save Settings</Button>
        <Button variant="outline" onClick={() => setDraft(null)} disabled={saving}>Cancel</Button>
      </div>
    </section>
  );
}
