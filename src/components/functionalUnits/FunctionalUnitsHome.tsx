"use client";

import { CountedSection } from "@/components/shared/CountedSection";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import { ArrowLeft, Plus, Search, Trash2, X } from "lucide-react";
import type { FunctionalUnit, UnitMember, UnitMemberRequest, UnitPerson } from "@/types/functionalUnit";
import { fuApi, personLine, requestSentText, statusText } from "./client";

// Functional Units: the campus Administration (/administration/functional-units, api = /api/location/functional-units),
// a college's Principal / College Admin (College Units tab of /principal/functional-units, `college`: the college's own
// units such as Exam Cell, Library) and a unit head (/functional-units, api = /api/college/functional-units) share this screen; the API decides what
// each may do (lib/functionalUnits/server.ts) and says so in the unit view's can* flags.

interface UnitView {
  unit: FunctionalUnit;
  parent: FunctionalUnit | null;
  subUnits: FunctionalUnit[];
  members: UnitMember[];
  requests: UnitMemberRequest[];
  canEditSettings: boolean;
  canNameHead: boolean;
}

interface CollegeUnitsData {
  units: FunctionalUnit[];
  seats: { id: string; label: string; role: string; holderName: string; unitName: string | null }[];
  staffUnits: string[];
}

export function FunctionalUnitsHome({ api, admin, college, embedded }: { api: string; admin?: boolean; college?: boolean; embedded?: boolean }) {
  const [unitId, setUnitId] = useState<string | null>(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("unit")));
  const open = (id: string | null) => {
    setUnitId(id);
    const tab = college ? "tab=units" : "";
    window.history.replaceState(null, "", id ? `?${tab ? `${tab}&` : ""}unit=${id}` : tab ? `?${tab}` : window.location.pathname);
  };
  return (
    <div className="space-y-5">
      {!embedded && (
        <PageHeader
          title={admin ? "Functional Units" : "My Unit"}
          description={admin
            ? "Campus units such as Admission Hub: name each unit's head; members come from any college of the campus."
            : "The units you head: their members, sub-units, and the requests waiting for approval."}
        />
      )}
      {unitId ? <UnitDetail api={api} admin={admin} unitId={unitId} onOpen={open} /> : <UnitList api={api} admin={admin} college={college} onOpen={open} />}
    </div>
  );
}

function UnitList({ api, admin, college, onOpen }: { api: string; admin?: boolean; college?: boolean; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const listUrl = college ? `${api}?view=collegeUnits` : api;
  const q = useQuery({ queryKey: ["functional-units", listUrl], queryFn: () => fuApi<{ units: FunctionalUnit[] } & Partial<CollegeUnitsData>>(listUrl) });
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [seatId, setSeatId] = useState("");
  const [staffUnit, setStaffUnit] = useState("");
  const [busy, setBusy] = useState(false);
  const seats = q.data?.seats ?? [];
  const pickSeat = (id: string) => {
    setSeatId(id);
    const s = seats.find((x) => x.id === id);
    if (s && !name.trim()) setName(s.label);
    if (s && !staffUnit) { const match = (q.data?.staffUnits ?? []).find((u) => u.toLowerCase() === s.label.toLowerCase()); if (match) setStaffUnit(match); }
  };
  const create = async () => {
    setBusy(true);
    try {
      const r = await fuApi<{ unit: FunctionalUnit & { notes?: string[] } }>(api, "POST", college ? { name, code, seatId, staffUnit } : { name, code });
      toast({ title: "Unit created.", ...(r.unit.notes?.length ? { description: r.unit.notes.join(" ") } : {}) });
      setName(""); setCode(""); setSeatId(""); setStaffUnit("");
      await qc.invalidateQueries({ queryKey: ["functional-units"] });
      onOpen(r.unit.id);
    } catch (e) { toast({ title: (e as Error).message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  if (q.isLoading) return <div className="h-32 animate-pulse rounded-lg bg-muted" />;
  if (q.isError) return <p className="text-sm text-destructive">{(q.error as Error).message}</p>;
  const units = q.data?.units ?? [];
  return (
    <div className="space-y-4">
      {college && (
        <Card>
          <CardHeader><CardTitle className="text-base">New College Unit</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">Make an office (Exam Cell, Library, R&amp;D ...) a Functional Unit. The holder of its office seat is the head and decides the leave and permissions of its members; the staff filed under the staff unit are added at once. The head requests faculty from their HOD.</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <Label>Office Seat</Label>
                <select className={SELECT} value={seatId} onChange={(e) => pickSeat(e.target.value)}>
                  <option value="">No seat (name the head)</option>
                  {seats.map((s) => <option key={s.id} value={s.id} disabled={!!s.unitName}>{s.label}{s.holderName ? ` - ${s.holderName}` : " - empty"}{s.unitName ? ` (heads ${s.unitName})` : ""}</option>)}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label>Staff Unit</Label>
                <select className={SELECT} value={staffUnit} onChange={(e) => setStaffUnit(e.target.value)}>
                  <option value="">None</option>
                  {(q.data?.staffUnits ?? []).map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </div>
              <div className="space-y-1.5"><Label>Unit Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Exam Cell" /></div>
              <div className="space-y-1.5"><Label>Code</Label><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="EXAM" /></div>
            </div>
            <Button onClick={create} disabled={busy || !name.trim()}><Plus className="mr-1 h-4 w-4" />Create Unit</Button>
          </CardContent>
        </Card>
      )}
      {admin && (
        <Card>
          <CardHeader><CardTitle className="text-base">New Unit</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px] flex-1 space-y-1.5"><Label>Unit Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Admission Hub" /></div>
            <div className="w-40 space-y-1.5"><Label>Code</Label><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="AH" /></div>
            <Button onClick={create} disabled={busy || !name.trim()}><Plus className="mr-1 h-4 w-4" />Create Unit</Button>
          </CardContent>
        </Card>
      )}
      {units.length === 0 ? (
        <p className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          {admin || college ? "No units yet. Create the first one above." : "You don't head any unit."}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {units.map((u) => (
            <button key={u.id} type="button" onClick={() => onOpen(u.id)}
              className={cn("rounded-lg border bg-card p-4 text-left hover:border-primary", u.parentId && "border-dashed")}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{u.name}</span>
                <span className="flex gap-1">
                  {u.parentId && <Badge variant="outline">Sub-unit</Badge>}
                  {!u.active && <Badge variant="secondary">Closed</Badge>}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{u.code}{u.parentName ? ` · in ${u.parentName}` : ""}{u.seatLabel ? ` · Seat: ${u.seatLabel}` : ""}{u.staffUnit ? ` · Staff: ${u.staffUnit}` : ""}</p>
              <p className="mt-2 text-sm">{u.head ? `Head: ${u.head.name} (${u.head.collegeName})` : u.pendingHead ? `Head waiting for approval: ${u.pendingHead.name}` : "No head yet"}</p>
              {/* Check-in rules: set on the top unit (a sub-unit follows it). Without an area, members can't check in. */}
              {!u.parentId && (
                <div className="mt-2 space-y-0.5 text-xs">
                  <p className={u.timings ? "text-muted-foreground" : "text-amber-700"}>
                    {u.timings ? `Timings: ${u.timings.startTime}${u.timings.endTime ? ` - ${u.timings.endTime}` : ""}, ${u.timings.graceMinutes} min grace` : "Timings: not set (the members' college timings apply)"}
                  </p>
                  <p className={u.campusLocation || u.collegeId ? "text-muted-foreground" : "font-medium text-red-700"}>
                    {u.campusLocation ? `Check-in area: set${u.campusLocation.shape === "circle" ? ` (${u.campusLocation.radiusMeters} m)` : ""}` : u.collegeId ? "Check-in area: the college's" : "Check-in area: not set - members can't check in"}
                  </p>
                </div>
              )}
              <p className="mt-3 text-xs font-medium text-primary">Open Unit (Members, Sub-units, Settings) →</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function UnitDetail({ api, admin, unitId, onOpen }: { api: string; admin?: boolean; unitId: string; onOpen: (id: string | null) => void }) {
  const qc = useQueryClient();
  const url = `${api}/${unitId}`;
  const q = useQuery({ queryKey: ["functional-units", api, unitId], queryFn: () => fuApi<UnitView>(url) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["functional-units"] });
  const act = async (body: Record<string, unknown>, done: string | ((r: Record<string, unknown>) => string)) => {
    try {
      const r = await fuApi<Record<string, unknown>>(url, "POST", body);
      toast({ title: typeof done === "string" ? done : done(r) });
      await refresh();
      return true;
    } catch (e) { toast({ title: (e as Error).message, variant: "destructive" }); return false; }
  };
  const sent = (r: Record<string, unknown>) => requestSentText((r.request as { status?: UnitMemberRequest["status"] } | undefined)?.status);

  if (q.isLoading) return <div className="h-40 animate-pulse rounded-lg bg-muted" />;
  if (q.isError) return (
    <div className="space-y-3">
      <Button variant="outline" size="sm" onClick={() => onOpen(null)}><ArrowLeft className="mr-1 h-4 w-4" />All Units</Button>
      <p className="text-sm text-destructive">{(q.error as Error).message}</p>
    </div>
  );
  const v = q.data!;
  const { unit } = v;
  const studentsAllowed = !!unit.parentId && !unit.collegeId;
  const collegeTop = !!unit.collegeId && !unit.parentId;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => onOpen(v.parent ? v.parent.id : null)}>
          <ArrowLeft className="mr-1 h-4 w-4" />{v.parent ? v.parent.name : "All Units"}
        </Button>
        <h2 className="text-lg font-semibold">{unit.name}</h2>
        <Badge variant="outline">{unit.code}</Badge>
        {!unit.active && <Badge variant="secondary">Closed</Badge>}
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Head</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          {unit.head ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{unit.head.name} · {unit.head.department} · {unit.head.collegeName}</span>
              {v.canNameHead && <Button variant="outline" size="sm" onClick={() => act({ action: "REMOVE_HEAD" }, "Head removed.")}>Remove Head</Button>}
            </div>
          ) : <p className="text-muted-foreground">No head yet.</p>}
          {unit.pendingHead && <p className="text-amber-700">Waiting for approval: {unit.pendingHead.name} ({unit.pendingHead.collegeName}).</p>}
          {collegeTop && unit.seatId && <p className="text-xs text-muted-foreground">The head is the holder of the {unit.seatLabel} seat. Change the holder in Role Assignments; the unit follows.</p>}
          {v.canNameHead && collegeTop && unit.active && (
            <PersonPicker api={api} unitId={unit.id} kinds={["FACULTY", "SUPPORTING"]} label={unit.head ? "Change Head" : "Name the Head"}
              onPick={(p) => act({ action: "SET_HEAD", uid: p.uid }, "Head set.")} />
          )}
          {v.canNameHead && !collegeTop && !unit.pendingHead && unit.active && (
            <PersonPicker api={api} kinds={["FACULTY", "SUPPORTING"]} label={unit.head ? "Change Head" : "Name the Head"}
              onPick={(p) => act({ action: "REQUEST", purpose: "HEAD", kind: p.kind, collegeId: p.collegeId, recordId: p.recordId }, sent)} />
          )}
          {!collegeTop && <p className="text-xs text-muted-foreground">A head is approved by their HOD, then the Principal or Vice Principal of their college. Supporting Staff outside a department go to the Principal or Vice Principal directly.</p>}
        </CardContent>
      </Card>

      {v.requests.length > 0 && (
        <CountedSection title="Waiting for Approval" count={v.requests.length}>
          <Card className="divide-y">
            {v.requests.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span>{personLine(r.person)} · {r.purpose === "HEAD" ? "as Head" : "as Member"} · <span className="text-amber-700">{statusText(r.status)}</span></span>
                <Button variant="ghost" size="sm" onClick={() => act({ action: "CANCEL_REQUEST", collegeId: r.collegeId, requestId: r.id }, "Request withdrawn.")}><X className="mr-1 h-4 w-4" />Withdraw</Button>
              </div>
            ))}
          </Card>
        </CountedSection>
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">Members ({v.members.length})</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {unit.active && collegeTop && unit.staffUnit && v.canEditSettings && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
              <span className="text-muted-foreground">Supporting staff filed under {unit.staffUnit} join at once.</span>
              <Button variant="outline" size="sm" onClick={() => act({ action: "ADD_STAFF_UNIT" }, (r) => {
                const added = Number(r.added ?? 0);
                return added ? `${added} staff added.` : "No new staff to add.";
              })}><Plus className="mr-1 h-4 w-4" />Add Office Staff</Button>
            </div>
          )}
          {unit.active && (
            <PersonPicker api={api} unitId={unit.collegeId ? unit.id : undefined} kinds={studentsAllowed ? ["FACULTY", "SUPPORTING", "STUDENT"] : ["FACULTY", "SUPPORTING"]} label="Add Member"
              onPick={(p) => act({ action: "REQUEST", purpose: "MEMBER", kind: p.kind, collegeId: p.collegeId, recordId: p.recordId }, sent)} />
          )}
          {v.members.length === 0 ? <p className="text-sm text-muted-foreground">No members yet.</p> : (
            <div className="divide-y rounded-md border">
              {v.members.map((m) => (
                <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span>{personLine(m.person)} <span className="text-xs text-muted-foreground">since {m.from.split("-").reverse().join("/")}</span></span>
                  <Button variant="ghost" size="sm" onClick={() => { if (confirm(`Remove ${m.person.name} from ${unit.name}?`)) void act({ action: "REMOVE_MEMBER", memberId: m.id }, "Member removed."); }}>
                    <Trash2 className="mr-1 h-4 w-4" />Remove
                  </Button>
                </div>
              ))}
            </div>
          )}
          {!studentsAllowed && (
            <p className="text-xs text-muted-foreground">
              {unit.collegeId
                ? "Faculty stay in their department; their HOD releases them to the unit. Department Supporting Staff are approved by their HOD, other Supporting Staff by the Principal or Vice Principal."
                : "Faculty and department Supporting Staff are approved by their HOD, then the Principal or Vice Principal; other Supporting Staff by the Principal or Vice Principal. Students can be added to a sub-unit (approved by their HOD)."}
            </p>
          )}
        </CardContent>
      </Card>

      {!unit.parentId && <SubUnits unit={unit} subs={v.subUnits} onOpen={onOpen} onCreate={(name, code) => act({ action: "CREATE_SUB_UNIT", name, code }, "Sub-unit created.")} />}
      {admin && !unit.parentId && !unit.collegeId && unit.active && (
        <label className="flex items-start gap-3 rounded-lg border bg-card p-4 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={!!unit.songDesk}
            onChange={(e) => void act({ action: "UPDATE", expectedVersion: unit.version, songDesk: e.target.checked }, "Unit saved.")} />
          <span><span className="font-medium">Keeps the Song List</span><span className="block text-muted-foreground">Its head and members add the songs people pick for events (Radio Vishnu). One unit per campus.</span></span>
        </label>
      )}
      {v.canEditSettings && <UnitSettings unit={unit} onSave={(body) => act({ action: "UPDATE", expectedVersion: unit.version, ...body }, "Unit saved.")} />}
    </div>
  );
}

function SubUnits({ unit, subs, onOpen, onCreate }: { unit: FunctionalUnit; subs: FunctionalUnit[]; onOpen: (id: string) => void; onCreate: (name: string, code: string) => Promise<boolean> }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Sub-units ({subs.length})</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {subs.length > 0 && (
          <div className="divide-y rounded-md border">
            {subs.map((s) => (
              <button key={s.id} type="button" onClick={() => onOpen(s.id)} className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50">
                <span className="font-medium">{s.name} <span className="text-xs text-muted-foreground">{s.code}</span></span>
                <span className="text-muted-foreground">{s.head ? `Head: ${s.head.name}` : "No head yet"}{!s.active ? " · Closed" : ""}</span>
              </button>
            ))}
          </div>
        )}
        {unit.active && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[200px] flex-1 space-y-1.5"><Label>Sub-unit Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="w-32 space-y-1.5"><Label>Code</Label><Input value={code} onChange={(e) => setCode(e.target.value)} /></div>
            <Button variant="outline" disabled={!name.trim()} onClick={async () => { if (await onCreate(name, code)) { setName(""); setCode(""); } }}><Plus className="mr-1 h-4 w-4" />Add Sub-unit</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function UnitSettings({ unit, onSave }: { unit: FunctionalUnit; onSave: (body: Record<string, unknown>) => Promise<boolean> }) {
  const t = unit.timings;
  const c = unit.campusLocation?.shape === "circle" ? unit.campusLocation : null;
  const [start, setStart] = useState(t?.startTime ?? "09:00");
  const [grace, setGrace] = useState(String(t?.graceMinutes ?? 5));
  const [end, setEnd] = useState(t?.endTime ?? "");
  const [lat, setLat] = useState(c ? String(c.latitude) : "");
  const [lng, setLng] = useState(c ? String(c.longitude) : "");
  const [radius, setRadius] = useState(c ? String(c.radiusMeters) : "150");
  const save = () => onSave({
    timings: { startTime: start, graceMinutes: Number(grace), ...(end ? { endTime: end } : {}) },
    campusLocation: lat && lng ? { shape: "circle", latitude: Number(lat), longitude: Number(lng), radiusMeters: Number(radius) } : null,
  });
  const here = () => navigator.geolocation?.getCurrentPosition(
    (p) => { setLat(p.coords.latitude.toFixed(6)); setLng(p.coords.longitude.toFixed(6)); },
    () => toast({ title: "Unable to read your location. Allow location access and try again.", variant: "destructive" }),
  );
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Timings and Location</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">Members and heads of this unit (and its sub-units) check in and out inside this area, and are marked late on these timings instead of their college&apos;s. Without an area, they cannot check in. Use My Location while standing at the unit to fill it in.</p>
        <div className="flex flex-wrap gap-3">
          <div className="w-32 space-y-1.5"><Label>Start Time</Label><Input value={start} onChange={(e) => setStart(e.target.value)} placeholder="09:00" /></div>
          <div className="w-32 space-y-1.5"><Label>Grace Minutes</Label><Input value={grace} onChange={(e) => setGrace(e.target.value)} inputMode="numeric" /></div>
          <div className="w-32 space-y-1.5"><Label>End Time</Label><Input value={end} onChange={(e) => setEnd(e.target.value)} placeholder="17:00" /></div>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-40 space-y-1.5"><Label>Latitude</Label><Input value={lat} onChange={(e) => setLat(e.target.value)} /></div>
          <div className="w-40 space-y-1.5"><Label>Longitude</Label><Input value={lng} onChange={(e) => setLng(e.target.value)} /></div>
          <div className="w-32 space-y-1.5"><Label>Radius (m)</Label><Input value={radius} onChange={(e) => setRadius(e.target.value)} inputMode="numeric" /></div>
          <Button variant="outline" onClick={here}>Use My Location</Button>
        </div>
        <Button onClick={save}>Save</Button>
      </CardContent>
    </Card>
  );
}

const KIND_LABEL: Record<UnitPerson["kind"], string> = { FACULTY: "Faculty", SUPPORTING: "Supporting Staff", STUDENT: "Student" };

/** The toast after a request is sent. */
export const sentFor = (p: UnitPerson) => (p.kind === "SUPPORTING" ? "Sent for approval." : "Sent for approval to their HOD.");

type Hit = UnitPerson & { exited?: boolean };

/** A result row: name and ID, plus only what the filters don't already say (department, college). */
function pickLine(p: Hit, collegePicked: boolean, departmentPicked: boolean): string {
  const id = p.kind === "STUDENT" ? p.rollNumber : p.employeeId;
  const cls = p.kind === "STUDENT" && p.year ? `${["", "I", "II", "III", "IV", "V"][p.year] ?? p.year}${p.section ? `-${p.section}` : ""}` : "";
  return [p.name, id, departmentPicked ? cls : [p.department, cls].filter(Boolean).join(" "), collegePicked ? "" : p.collegeName].filter(Boolean).join(" · ");
}
const SELECT = "h-11 w-full rounded-md border border-input bg-background px-3 text-sm";

export function PersonPicker({ api, kinds, label, onPick, unitId }: { api: string; kinds: UnitPerson["kind"][]; label: string; onPick: (p: UnitPerson) => Promise<boolean>; unitId?: string }) {
  const [kind, setKind] = useState<UnitPerson["kind"]>(kinds[0]);
  const [collegeId, setCollegeId] = useState("");
  const [department, setDepartment] = useState("");
  const [year, setYear] = useState("");
  const [section, setSection] = useState("");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [busy, setBusy] = useState(false);
  // Supporting Staff also list the office units, so their choices are loaded on their own.
  const optionsKind = kind === "SUPPORTING" ? "SUPPORTING" : "";
  const options = useQuery({
    queryKey: ["functional-units", "people-options", api, optionsKind, unitId ?? ""],
    queryFn: () => fuApi<{ colleges: { id: string; name: string; departments: string[] }[] }>(`${api}/people?options=1${optionsKind ? `&kind=${optionsKind}` : ""}${unitId ? `&unitId=${unitId}` : ""}`),
    staleTime: 5 * 60_000,
  });
  const colleges = options.data?.colleges ?? [];
  // A college unit's picker is its own college only: picked for you.
  const onlyCollege = colleges.length === 1 && !!unitId ? colleges[0].id : "";
  const picked = colleges.find((c) => c.id === (collegeId || onlyCollege));
  const departments = picked?.departments ?? [];
  const browsing = !!(collegeId || onlyCollege) && !!department;
  const canSearch = browsing || q.trim().length >= 2;
  const search = async () => {
    setBusy(true);
    try {
      const params = new URLSearchParams({ kind, q: q.trim() });
      if (unitId) params.set("unitId", unitId);
      if (collegeId || onlyCollege) params.set("collegeId", collegeId || onlyCollege);
      if (department) params.set("department", department);
      if (kind === "STUDENT" && year) params.set("year", year);
      if (kind === "STUDENT" && section.trim()) params.set("section", section.trim());
      const found = await fuApi<{ people: Hit[]; truncated?: boolean }>(`${api}/people?${params}`);
      setHits(found.people);
      setTruncated(!!found.truncated);
    } catch (e) { toast({ title: (e as Error).message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const reset = () => setHits(null);
  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        {kinds.length > 1 && (
          <div className="flex gap-1">
            {kinds.map((k) => (
              <button key={k} type="button" onClick={() => { setKind(k); setDepartment(""); reset(); }}
                className={cn("rounded-full border px-3 py-1 text-xs", kind === k ? "border-foreground bg-foreground text-background" : "bg-card")}>
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <Label>College</Label>
          <select className={SELECT} value={collegeId || onlyCollege} disabled={!!onlyCollege} onChange={(e) => { setCollegeId(e.target.value); setDepartment(""); reset(); }}>
            {!onlyCollege && <option value="">All Colleges</option>}
            {colleges.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label>Department</Label>
          <select className={SELECT} value={department} disabled={!picked} onChange={(e) => { setDepartment(e.target.value); reset(); }}>
            <option value="">{picked ? "All Departments" : "Select a college first"}</option>
            {departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
        {kind === "STUDENT" && (
          <>
            <div className="space-y-1.5">
              <Label>Year</Label>
              <select className={SELECT} value={year} onChange={(e) => { setYear(e.target.value); reset(); }}>
                <option value="">All Years</option>
                {[1, 2, 3, 4, 5].map((y) => <option key={y} value={y}>{["", "I", "II", "III", "IV", "V"][y]} Year</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>Section</Label>
              <Input value={section} onChange={(e) => { setSection(e.target.value); reset(); }} placeholder="A" />
            </div>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[220px] flex-1 space-y-1.5">
          <Label>{browsing ? "Filter by Name or ID (optional)" : kind === "STUDENT" ? "Regd. No" : "Name or Employee ID"}</Label>
          <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && canSearch) void search(); }}
            placeholder={kind === "STUDENT" ? "Regd. No or name" : "Employee ID or name"} />
        </div>
        <Button variant="outline" onClick={search} disabled={busy || !canSearch}><Search className="mr-1 h-4 w-4" />{browsing ? "Show" : "Search"}</Button>
      </div>
      {!hits && <p className="text-xs text-muted-foreground">Pick a college and department to list everyone in it, or type a name / {kind === "STUDENT" ? "Regd. No" : "Employee ID"}. Then Select the person to send the request.</p>}
      {hits && (hits.length === 0 ? <p className="text-sm text-muted-foreground">No one found for these filters.</p> : (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">{hits.length} found{truncated ? ". More people match. Search by name or ID." : ""}</p>
          <div className="max-h-96 divide-y overflow-y-auto rounded-md border bg-card">
            {hits.map((p) => (
              <div key={`${p.collegeId}-${p.recordId}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span>{pickLine(p, !!collegeId, !!department)}{p.exited ? " · Resigned / Retired" : ""}</span>
                <Button size="sm" disabled={p.exited} onClick={async () => { if (await onPick(p)) { setHits(null); setQ(""); } }}>Select</Button>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
