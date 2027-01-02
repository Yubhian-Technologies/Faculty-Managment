"use client";

import { CountedSection } from "@/components/shared/CountedSection";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { downloadTableXlsx } from "@/lib/attendance/tableExport";
import { Check, Download, Fingerprint, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import { LEAVE_TYPE_LABELS } from "@/types/leave";
import type { UnitLeaveRow, UnitPermissionRow } from "@/lib/functionalUnits/inbox";
import type { FunctionalUnit, UnitMember, UnitMemberRequest } from "@/types/functionalUnit";
import type { RosterDay, RosterRow, TodayStatus, UnitRoster } from "@/lib/functionalUnits/roster";
import type { UnitMonthRow } from "@/lib/functionalUnits/unitAttendance";
import { LeaveBalanceNote, LeaveRows, RequestHead, RequestRows } from "@/components/leave/RequestCardParts";
import { RegularizationInbox } from "@/components/attendance/regularization/RegularizationInbox";
import { AttendancePermissionsPanel } from "@/components/attendance/permissions/AttendancePermissionsPanel";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { useAuthStore } from "@/store/authStore";
import { PersonPicker, sentFor } from "../FunctionalUnitsHome";
import { fuApi, personLine, statusText } from "../client";
import { StatCard, TODAY_LABEL, TodayBadge, UNIT_API, UnitWorkspace, classOf, idOf, roleOf, type WorkspaceCtx } from "./UnitWorkspace";

const SELECT = "h-10 rounded-md border border-input bg-background px-3 text-sm";

interface UnitViewData { unit: FunctionalUnit; subUnits: FunctionalUnit[]; members: UnitMember[]; requests: UnitMemberRequest[]; canNameHead: boolean }

function useAct() {
  const qc = useQueryClient();
  return async (unitId: string, body: Record<string, unknown>, done: string) => {
    try {
      await fuApi(`${UNIT_API}/${unitId}`, "POST", body);
      toast({ title: done });
      await qc.invalidateQueries({ queryKey: ["functional-units"] });
      return true;
    } catch (e) { toast({ title: (e as Error).message, variant: "destructive" }); return false; }
  };
}

const Loading = () => <div className="h-40 animate-pulse rounded-lg bg-muted" />;

function counts(rows: RosterRow[]) {
  // Faculty and supporting staff check in; students don't.
  const staff = rows.filter((r) => r.person.kind !== "STUDENT");
  const faculty = staff.filter((r) => r.person.kind === "FACULTY");
  const by = (s: TodayStatus[]) => staff.filter((r) => r.today && s.includes(r.today.status)).length;
  return {
    faculty: faculty.length, supporting: staff.length - faculty.length, staff: staff.length, students: rows.length - staff.length,
    present: by(["PRESENT", "LATE", "HALF_DAY"]), late: by(["LATE"]), leave: by(["ON_LEAVE", "ON_DUTY"]), notIn: by(["NOT_CHECKED_IN", "ABSENT"]),
  };
}

// ---------- Dashboard ----------

export function UnitDashboardPage() {
  return (
    <UnitWorkspace title="Unit Dashboard" description="Today at your unit: who is in, who is away, and what is waiting for you.">
      {(ctx) => <Dashboard {...ctx} />}
    </UnitWorkspace>
  );
}

function Dashboard({ unit, roster, rosterLoading }: WorkspaceCtx) {
  const view = useQuery({ queryKey: ["functional-units", UNIT_API, unit.id], queryFn: () => fuApi<UnitViewData>(`${UNIT_API}/${unit.id}`) });
  if (rosterLoading || !roster) return <Loading />;
  const c = counts(roster.rows);
  const subs = roster.units.filter((u) => u.id !== unit.id);
  const notIn = roster.rows.filter((r) => r.today && (r.today.status === "NOT_CHECKED_IN" || r.today.status === "ABSENT"));
  const away = roster.rows.filter((r) => r.today && (r.today.status === "ON_LEAVE" || r.today.status === "ON_DUTY"));
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Faculty" value={c.faculty} />
        {c.supporting > 0 && <StatCard label="Supporting Staff" value={c.supporting} />}
        {(unit.parentId || subs.length > 0 || c.students > 0) && <StatCard label="Students" value={c.students} />}
        <StatCard label="Present Today" value={c.present} tone="text-green-700" />
        <StatCard label="Late" value={c.late} tone="text-amber-700" />
        <StatCard label="On Leave / On Duty" value={c.leave} tone="text-blue-700" />
        <StatCard label="Not Checked In" value={c.notIn} tone={c.notIn ? "text-red-700" : ""} />
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Waiting for You</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <WaitingCounts unitId={unit.id} />
          {(view.data?.requests.length ?? 0) > 0 && (
            <p>
              {view.data!.requests.length} member {view.data!.requests.length === 1 ? "request is" : "requests are"} waiting for HOD / Principal approval.{" "}
              <Link href="/functional-units/members" className="font-medium text-primary underline">View</Link>
            </p>
          )}
        </CardContent>
      </Card>

      {subs.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Sub-Units</CardTitle></CardHeader>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-muted-foreground"><th className="px-4 py-2">Sub-Unit</th><th className="px-4 py-2">Head</th><th className="px-4 py-2">Faculty</th><th className="px-4 py-2">Supporting Staff</th><th className="px-4 py-2">Students</th><th className="px-4 py-2">Present Today</th></tr></thead>
              <tbody>
                {subs.map((s) => {
                  const k = counts(roster.rows.filter((r) => r.unitId === s.id));
                  return (
                    <tr key={s.id} className="border-b last:border-0">
                      <td className="px-4 py-2 font-medium">{s.name}</td>
                      <td className="px-4 py-2">{s.head?.name ?? <span className="text-muted-foreground">No head yet</span>}</td>
                      <td className="px-4 py-2">{k.faculty}</td><td className="px-4 py-2">{k.supporting}</td><td className="px-4 py-2">{k.students}</td><td className="px-4 py-2">{k.present} of {k.staff}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <PeopleCard title={`Not Checked In (${notIn.length})`} rows={notIn} empty="Everyone has checked in." unit={unit} />
        <PeopleCard title={`On Leave / On Duty (${away.length})`} rows={away} empty="No one is away today." unit={unit} />
      </div>
      <p className="text-xs text-muted-foreground">Today = {dmy(roster.date)}. Members still check in at their own college until unit check-in is switched on.</p>
    </div>
  );
}

function WaitingCounts({ unitId }: { unitId: string }) {
  const leave = useQuery({ queryKey: ["functional-units", "leave", unitId], queryFn: () => fuApi<{ requests: UnitLeaveRow[] }>(`${UNIT_API}/leave?unit=${unitId}`) });
  const perms = useQuery({ queryKey: ["functional-units", "permissions", unitId], queryFn: () => fuApi<{ permissions: UnitPermissionRow[] }>(`${UNIT_API}/permissions?unit=${unitId}`) });
  const l = leave.data?.requests.filter((r) => r.canDecide).length ?? 0;
  const p = perms.data?.permissions.filter((r) => r.canDecide).length ?? 0;
  return (
    <div className="flex flex-wrap gap-3">
      <Link href="/functional-units/leave" className="rounded-md border px-3 py-2 hover:border-primary">Leave Requests <span className={`ml-1 font-semibold ${l ? "text-amber-700" : ""}`}>{leave.isLoading ? "…" : l}</span></Link>
      <Link href="/functional-units/permissions" className="rounded-md border px-3 py-2 hover:border-primary">Permissions <span className={`ml-1 font-semibold ${p ? "text-amber-700" : ""}`}>{perms.isLoading ? "…" : p}</span></Link>
    </div>
  );
}

function PeopleCard({ title, rows, empty, unit }: { title: string; rows: RosterRow[]; empty: string; unit: FunctionalUnit }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent className="p-0">
        {rows.length === 0 ? <p className="px-4 pb-4 text-sm text-muted-foreground">{empty}</p> : (
          <div className="max-h-80 divide-y overflow-y-auto">
            {rows.map((r) => (
              <div key={r.key} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                <span>{r.person.name} <span className="text-muted-foreground">· {idOf(r)}{r.unitId !== unit.id ? ` · ${r.unitName}` : ""}</span></span>
                <TodayBadge today={r.today} />
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------- Members ----------

export function UnitMembersPage() {
  return (
    <UnitWorkspace title="Unit Members" description="Everyone in your unit and its sub-units, with today's attendance. Add or remove members here.">
      {(ctx) => <Members {...ctx} />}
    </UnitWorkspace>
  );
}

function Members({ unit, roster, rosterLoading }: WorkspaceCtx) {
  const act = useAct();
  const view = useQuery({ queryKey: ["functional-units", UNIT_API, unit.id], queryFn: () => fuApi<UnitViewData>(`${UNIT_API}/${unit.id}`) });
  const [q, setQ] = useState("");
  const [inUnit, setInUnit] = useState("");
  const [kind, setKind] = useState("");
  const [collegeId, setCollegeId] = useState("");
  const [adding, setAdding] = useState(false);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (roster?.rows ?? []).filter((r) =>
      (!inUnit || r.unitId === inUnit) && (!kind || r.person.kind === kind) && (!collegeId || r.person.collegeId === collegeId)
      && (!needle || [r.person.name, idOf(r), r.person.department, r.designation, r.mobile].some((v) => v?.toLowerCase().includes(needle))));
  }, [roster, q, inUnit, kind, collegeId]);
  if (rosterLoading || !roster) return <Loading />;
  const colleges = [...new Map(roster.rows.map((r) => [r.person.collegeId, r.person.collegeName])).entries()];
  const multiUnit = roster.units.length > 1;
  const studentsAllowed = !!unit.parentId && !unit.collegeId;
  const exportXlsx = () => downloadTableXlsx({
    title: `${unit.name} - Members`, subtitle: `As on ${dmy(roster.date)}`,
    headers: ["Name", "Employee ID / Regd. No", "Role", ...(multiUnit ? ["Unit"] : []), "College", "Department", "Designation / Class", "Mobile No", "Email", "Today", "In the Unit Since"],
    rows: rows.map((r) => [r.person.name, idOf(r), roleOf(r, unit), ...(multiUnit ? [r.unitName] : []), r.person.collegeName, r.person.department,
      r.designation ?? classOf(r), r.mobile ?? "", r.email ?? "", r.today ? `${TODAY_LABEL[r.today.status]}${r.today.checkIn ? ` ${r.today.checkIn}` : ""}` : "", r.since ? dmy(r.since) : ""]),
  }, `${unit.code}_members.xlsx`);

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-6">
          <div className="min-w-[220px] flex-1 space-y-1.5"><Label>Search</Label><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, ID, department, mobile" /></div>
          {multiUnit && (
            <div className="space-y-1.5"><Label>Unit</Label>
              <select className={SELECT} value={inUnit} onChange={(e) => setInUnit(e.target.value)}>
                <option value="">All Units</option>
                {roster.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </div>
          )}
          {new Set(roster.rows.map((r) => r.person.kind)).size > 1 && (
            <div className="space-y-1.5"><Label>Type</Label>
              <select className={SELECT} value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">Everyone</option><option value="FACULTY">Faculty</option><option value="SUPPORTING">Supporting Staff</option><option value="STUDENT">Students</option>
              </select>
            </div>
          )}
          {colleges.length > 1 && (
            <div className="space-y-1.5"><Label>College</Label>
              <select className={SELECT} value={collegeId} onChange={(e) => setCollegeId(e.target.value)}>
                <option value="">All Colleges</option>
                {colleges.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </div>
          )}
          <Button variant="outline" onClick={exportXlsx} disabled={rows.length === 0}><Download className="mr-1 h-4 w-4" />Excel</Button>
          {unit.active && <Button onClick={() => setAdding((v) => !v)}><Plus className="mr-1 h-4 w-4" />Add Member</Button>}
        </CardContent>
      </Card>

      {adding && (
        <PersonPicker api={UNIT_API} unitId={unit.collegeId ? unit.id : undefined} kinds={studentsAllowed ? ["FACULTY", "SUPPORTING", "STUDENT"] : ["FACULTY", "SUPPORTING"]} label={`Add a Member to ${unit.name}`}
          onPick={async (p) => {
            const ok = await act(unit.id, { action: "REQUEST", purpose: "MEMBER", kind: p.kind, collegeId: p.collegeId, recordId: p.recordId }, sentFor(p));
            if (ok) setAdding(false);
            return ok;
          }} />
      )}

      {(view.data?.requests.length ?? 0) > 0 && (
        <CountedSection title="Waiting for Approval" count={view.data!.requests.length}>
          <Card className="divide-y">
            {view.data!.requests.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                <span>{personLine(r.person)} · {r.purpose === "HEAD" ? "as Head" : "as Member"} · <span className="text-amber-700">{statusText(r.status)}</span></span>
                <Button variant="ghost" size="sm" onClick={() => act(unit.id, { action: "CANCEL_REQUEST", collegeId: r.collegeId, requestId: r.id }, "Request withdrawn.")}><X className="mr-1 h-4 w-4" />Withdraw</Button>
              </div>
            ))}
          </Card>
        </CountedSection>
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">{rows.length === roster.rows.length ? `Members (${rows.length})` : `${rows.length} of ${roster.rows.length} Members`}</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {rows.length === 0 ? <p className="px-4 pb-4 text-sm text-muted-foreground">{roster.rows.length === 0 ? "No members yet. Use Add Member." : "No one matches these filters."}</p> : (
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="px-4 py-2">Name</th><th className="px-4 py-2">ID</th><th className="px-4 py-2">Role</th>{multiUnit && <th className="px-4 py-2">Unit</th>}
                  <th className="px-4 py-2">College / Department</th><th className="px-4 py-2">Designation</th><th className="px-4 py-2">Mobile No</th>
                  <th className="px-4 py-2">Today</th><th className="px-4 py-2">Since</th><th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-b last:border-0">
                    <td className="px-4 py-2 font-medium">{r.person.name}{r.email && <div className="text-xs font-normal text-muted-foreground">{r.email}</div>}</td>
                    <td className="px-4 py-2">{idOf(r)}</td>
                    <td className="px-4 py-2"><Badge variant={r.role === "HEAD" ? "default" : "outline"}>{roleOf(r, unit)}</Badge></td>
                    {multiUnit && <td className="px-4 py-2">{r.unitName}</td>}
                    <td className="px-4 py-2">{r.person.collegeName}<div className="text-xs text-muted-foreground">{r.person.department}</div></td>
                    <td className="px-4 py-2">{r.designation ?? classOf(r)}</td>
                    <td className="px-4 py-2">{r.mobile ?? ""}</td>
                    <td className="px-4 py-2"><TodayBadge today={r.today} /></td>
                    <td className="px-4 py-2">{r.since ? dmy(r.since) : ""}</td>
                    <td className="px-4 py-2 text-right">
                      {r.memberId && (
                        <Button variant="ghost" size="sm" onClick={() => { if (confirm(`Remove ${r.person.name} from ${r.unitName}?`)) void act(r.unitId, { action: "REMOVE_MEMBER", memberId: r.memberId }, "Member removed."); }}>
                          <Trash2 className="mr-1 h-4 w-4" />Remove
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Faculty and department Supporting Staff are approved by their HOD, then the Principal or Vice Principal of their college; other Supporting Staff by the Principal or Vice Principal{studentsAllowed ? "; a student by their HOD" : ""}.
        {!studentsAllowed && !unit.collegeId && " Students can be added to a sub-unit."}
      </p>
    </div>
  );
}

// ---------- Sub-Units (main head) ----------

export function UnitSubUnitsPage() {
  return (
    <UnitWorkspace title="Sub-Units" description="The sub-units under your unit, each with its own head. You create them and name their heads.">
      {(ctx) => <SubUnits {...ctx} />}
    </UnitWorkspace>
  );
}

function SubUnits({ unit, roster }: WorkspaceCtx) {
  const act = useAct();
  const view = useQuery({ queryKey: ["functional-units", UNIT_API, unit.id], queryFn: () => fuApi<UnitViewData>(`${UNIT_API}/${unit.id}`), enabled: !unit.parentId });
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [naming, setNaming] = useState<string | null>(null);
  if (unit.parentId) return <p className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{unit.name} is a sub-unit. Only a main unit has sub-units; pick the main unit above if you head it.</p>;
  if (view.isLoading || !view.data) return <Loading />;
  const subs = view.data.subUnits;
  return (
    <div className="space-y-4">
      {unit.active && (
        <Card>
          <CardHeader><CardTitle className="text-base">New Sub-Unit</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <div className="min-w-[200px] flex-1 space-y-1.5"><Label>Sub-Unit Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Vishnu Tech Hub" /></div>
            <div className="w-32 space-y-1.5"><Label>Code</Label><Input value={code} onChange={(e) => setCode(e.target.value)} /></div>
            <Button disabled={!name.trim()} onClick={async () => { if (await act(unit.id, { action: "CREATE_SUB_UNIT", name, code }, "Sub-unit created.")) { setName(""); setCode(""); } }}>
              <Plus className="mr-1 h-4 w-4" />Create Sub-Unit
            </Button>
          </CardContent>
        </Card>
      )}
      {subs.length === 0 ? <p className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">No sub-units yet.</p> : subs.map((s) => {
        const k = counts((roster?.rows ?? []).filter((r) => r.unitId === s.id));
        return (
          <Card key={s.id}>
            <CardContent className="space-y-3 pt-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{s.name}</span><Badge variant="outline">{s.code}</Badge>
                  {!s.active && <Badge variant="secondary">Closed</Badge>}
                </div>
                <span className="text-sm text-muted-foreground">{k.faculty} faculty · {k.supporting} supporting staff · {k.students} students · {k.present} present today</span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  Head: {s.head ? <span className="font-medium">{s.head.name} · {s.head.collegeName}</span> : <span className="text-muted-foreground">No head yet</span>}
                  {s.pendingHead && <span className="text-amber-700"> · Waiting for approval: {s.pendingHead.name}</span>}
                </span>
                <span className="flex gap-2">
                  {s.active && !s.pendingHead && <Button size="sm" variant="outline" onClick={() => setNaming(naming === s.id ? null : s.id)}>{s.head ? "Change Head" : "Name the Head"}</Button>}
                  {s.head && <Button size="sm" variant="ghost" onClick={() => { if (confirm(`Remove ${s.head!.name} as head of ${s.name}?`)) void act(s.id, { action: "REMOVE_HEAD" }, "Head removed."); }}>Remove Head</Button>}
                </span>
              </div>
              {naming === s.id && (
                <PersonPicker api={UNIT_API} unitId={s.collegeId ? s.id : undefined} kinds={["FACULTY", "SUPPORTING"]} label={`Head of ${s.name}`}
                  onPick={async (p) => {
                    const ok = await act(s.id, { action: "REQUEST", purpose: "HEAD", kind: p.kind, collegeId: p.collegeId, recordId: p.recordId }, sentFor(p));
                    if (ok) setNaming(null);
                    return ok;
                  }} />
              )}
            </CardContent>
          </Card>
        );
      })}
      <p className="text-xs text-muted-foreground">A sub-unit head is approved by their HOD, then the Principal or Vice Principal (Supporting Staff outside a department: the Principal or Vice Principal). The sub-unit head adds its members (faculty, supporting staff and students) on their own Members page.</p>
    </div>
  );
}

// ---------- Attendance (today; month and corrections come with unit check-in) ----------

export function UnitAttendancePage() {
  return (
    <UnitWorkspace title="Unit Attendance" description="Your members' check-in at the unit, day by day and by month. You correct a member's day when their scan failed.">
      {(ctx) => <Attendance {...ctx} />}
    </UnitWorkspace>
  );
}

const todayKey = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

type AttendanceTab = "day" | "permissions" | "regularize" | "month";
const ATTENDANCE_TABS: AttendanceTab[] = ["day", "permissions", "regularize", "month"];

function Attendance(ctx: WorkspaceCtx) {
  // Notifications link here with ?tab=permissions / regularize (the older Forgot Check-Out ones with ?tab=forgot) / month;
  // this renders in the browser only, after the unit loads.
  const [tab, setTab] = useState<AttendanceTab>(() => {
    const t = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("tab") : null;
    return t === "forgot" ? "regularize" : ATTENDANCE_TABS.includes(t as AttendanceTab) ? (t as AttendanceTab) : "day";
  });
  return (
    <div className="space-y-4">
      <SegmentedTabs
        options={[
          { key: "day", label: "Daily Attendance" },
          { key: "permissions", label: "Permissions" },
          { key: "regularize", label: "Regularizations" },
          { key: "month", label: "Monthly Report" },
        ]}
        value={tab}
        onChange={(k) => setTab(k as AttendanceTab)}
      />
      {tab === "day" ? <AttendanceDay {...ctx} />
        : tab === "permissions" ? <UnitAttendancePermissions unitId={ctx.unit.id} />
          : tab === "regularize" ? <RegularizationInbox unit={ctx.unit.id} /> : <AttendanceMonth {...ctx} />}
      {!ctx.unit.parentId && !ctx.unit.campusLocation && !ctx.unit.collegeId && (
        <p className="text-sm text-amber-700">The unit&apos;s check-in area is not set yet, so members can&apos;t check in. The campus Administration sets it in the unit&apos;s settings.</p>
      )}
    </div>
  );
}

function UnitAttendancePermissions({ unitId }: { unitId: string }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Standing check-in / check-out times for your members of this college, judged on the unit&apos;s timings. Their HOD sees them read only.</p>
      <AttendancePermissionsPanel unitId={unitId} />
    </div>
  );
}

/** A member's month opens for members of the head's own college (the records live there). */
function MemberLink({ uid, collegeId, name }: { uid?: string | null; collegeId: string; name: string }) {
  const own = useAuthStore((st) => st.user?.collegeId ?? "");
  if (!uid || collegeId !== own) return <>{name}</>;
  return <Link className="underline-offset-2 hover:underline" href={`/functional-units/attendance/${uid}`}>{name}</Link>;
}

function CheckInCell({ day }: { day?: RosterDay }) {
  if (!day?.checkIn) return <>-</>;
  const how = day.checkInHow;
  return (
    <span className="inline-flex items-center gap-1">
      {day.checkIn}
      {day.checkInVerified && (how?.method === "PASSKEY"
        ? <span title={`Phone unlock${how.device ? ` - ${how.device}` : ""}${how.viaComputer ? ", on a computer with the phone nearby (QR)" : ""} + location verified`}><Fingerprint className="h-3.5 w-3.5 text-green-600" aria-label="Phone unlock + location verified" /></span>
        : <ShieldCheck className="h-3.5 w-3.5 text-green-600" aria-label="Face + location verified" />)}
      {how?.viaComputer && <span className="rounded border px-1 text-[10px] font-medium text-muted-foreground" title="Checked in on a computer, signed by the registered phone held nearby (QR code)">Via Computer</span>}
      {how?.newDevice && <span className="rounded border border-amber-300 bg-amber-50 px-1 text-[10px] font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300" title="Made with a face or phone registered in the last 3 days">New Device</span>}
    </span>
  );
}

const leaveTypeOf = (day?: RosterDay) => day?.leaveType ?? (day?.status === "ON_LEAVE" ? "Leave" : "");
const reasonOf = (day?: RosterDay) =>
  [day?.remarks, day?.lateReason ? `Late: ${day.lateReason}` : null, day?.earlyOutReason ? `Early Out: ${day.earlyOutReason}` : null].filter(Boolean).join(" | ");

function AttendanceDay({ unit, roster: todayRoster, rosterLoading, refetchRoster }: WorkspaceCtx) {
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [date, setDate] = useState("");
  const [fixing, setFixing] = useState<RosterRow | null>(null);
  const other = useQuery({
    queryKey: ["functional-units", "roster", unit.id, date],
    queryFn: () => fuApi<UnitRoster>(`${UNIT_API}/${unit.id}?part=roster&date=${date}`),
    enabled: !!date && date !== todayKey(),
  });
  const roster = date && date !== todayKey() ? other.data : todayRoster;
  if ((date && date !== todayKey() ? other.isLoading : rosterLoading) || !roster) return <Loading />;
  const faculty = roster.rows.filter((r) => r.person.kind !== "STUDENT");
  const q = search.trim().toLowerCase();
  const rows = faculty
    .filter((r) => !status || r.today?.status === status)
    .filter((r) => !q || r.person.name.toLowerCase().includes(q) || (idOf(r) ?? "").toLowerCase().includes(q));
  const c = counts(faculty);
  const multiUnit = roster.units.length > 1;
  const exportXlsx = () => downloadTableXlsx({
    title: `${unit.name} - Daily Attendance`, subtitle: dmy(roster.date),
    headers: ["Name", "Employee ID", ...(multiUnit ? ["Unit"] : []), "College", "Department", "Status", "Check In", "Leave Type", "Check Out", "Reason"],
    rows: rows.map((r) => [r.person.name, idOf(r) ?? "", ...(multiUnit ? [r.unitName] : []), r.person.collegeName, r.person.department ?? "",
      r.today ? TODAY_LABEL[r.today.status] : "", r.today?.checkIn ?? "", leaveTypeOf(r.today), r.today?.checkOut ?? "", reasonOf(r.today)]),
  }, `${unit.code || unit.name}-attendance-${roster.date}.xlsx`);
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <StatCard label="Present" value={c.present} tone="text-green-700" />
        <StatCard label="Late" value={c.late} tone="text-amber-700" />
        <StatCard label="On Leave / On Duty" value={c.leave} tone="text-blue-700" />
        <StatCard label="Not Checked In" value={c.notIn} tone={c.notIn ? "text-red-700" : ""} />
      </div>
      {fixing && (
        <CorrectAttendance row={fixing} date={roster.date} onClose={() => setFixing(null)}
          onDone={() => { setFixing(null); refetchRoster(); void other.refetch(); }} />
      )}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{dmy(roster.date)}</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Input className="w-56" placeholder="Search name or Employee ID" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
            <Input type="date" className="w-44" value={date || roster.date} max={todayKey()} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
            <select className={SELECT} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
              <option value="">Every Status</option>
              {(Object.keys(TODAY_LABEL) as TodayStatus[]).map((s) => <option key={s} value={s}>{TODAY_LABEL[s]}</option>)}
            </select>
            <Button size="sm" variant="outline" disabled={rows.length === 0} onClick={() => void exportXlsx()}><Download className="mr-1 h-4 w-4" />Excel</Button>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {rows.length === 0 ? <p className="px-4 pb-4 text-sm text-muted-foreground">{q ? "No one matches the search." : "No one with this status."}</p> : (
            <table className="w-full min-w-[1000px] text-sm">
              <thead><tr className="border-b text-left text-muted-foreground"><th className="px-4 py-2">Name</th><th className="px-4 py-2">Employee ID</th>{multiUnit && <th className="px-4 py-2">Unit</th>}<th className="px-4 py-2">College</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Check In</th><th className="px-4 py-2">Leave Type</th><th className="px-4 py-2">Check Out</th><th className="px-4 py-2">Reason</th><th className="px-4 py-2" /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-b last:border-0 align-top">
                    <td className="px-4 py-2 font-medium"><MemberLink uid={r.person.uid} collegeId={r.person.collegeId} name={r.person.name} /></td><td className="px-4 py-2">{idOf(r)}</td>
                    {multiUnit && <td className="px-4 py-2">{r.unitName}</td>}
                    <td className="px-4 py-2">{r.person.collegeName}</td>
                    <td className="px-4 py-2"><TodayBadge today={r.today ? { status: r.today.status } : undefined} /></td>
                    <td className="px-4 py-2"><CheckInCell day={r.today} /></td>
                    <td className="px-4 py-2">{leaveTypeOf(r.today) ? <Badge variant="outline">{leaveTypeOf(r.today)}</Badge> : "-"}</td>
                    <td className="px-4 py-2">
                      <span className="inline-flex items-center gap-1">{r.today?.checkOut ?? "-"}{r.today?.checkOut && r.today.checkOutVerified && <ShieldCheck className="h-3.5 w-3.5 text-green-600" aria-label="Face + location verified" />}</span>
                    </td>
                    <td className="max-w-xs whitespace-normal break-words px-4 py-2 text-xs text-muted-foreground">{reasonOf(r.today) || "-"}</td>
                    <td className="px-4 py-2 text-right">
                      {!["ON_LEAVE", "HOLIDAY", "WEEKEND"].includes(r.today?.status ?? "") && (
                        <Button size="sm" variant="outline" onClick={() => setFixing(r)}>Correct</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">Click a member&apos;s name to open their month.</p>
    </div>
  );
}

function CorrectAttendance({ row, date, onClose, onDone }: { row: RosterRow; date: string; onClose: () => void; onDone: () => void }) {
  const [checkIn, setCheckIn] = useState(row.today?.checkIn ?? "");
  const [checkOut, setCheckOut] = useState(row.today?.checkOut ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await fuApi(`${UNIT_API}/attendance/correct`, "POST", {
        collegeId: row.person.collegeId, uid: row.person.uid, date,
        ...(checkIn && checkIn !== row.today?.checkIn ? { checkIn } : {}),
        ...(checkOut && checkOut !== row.today?.checkOut ? { checkOut } : {}),
        reason,
      });
      toast({ title: "Attendance updated." });
      onDone();
    } catch (e) { toast({ title: (e as Error).message, variant: "destructive" }); } finally { setBusy(false); }
  };
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Correct Attendance - {row.person.name}, {dmy(date)}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">For a day the member worked but couldn&apos;t check in or out themselves. It is saved in {row.person.collegeName}&apos;s records, marked as corrected by you, and the member is told.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1"><Label>Check In</Label><Input type="time" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} /></div>
          <div className="space-y-1"><Label>Check Out</Label><Input type="time" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} /></div>
          <div className="space-y-1"><Label>Reason</Label><Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Why it is being corrected" /></div>
        </div>
        <div className="flex gap-2">
          <Button size="sm" disabled={busy || !reason.trim()} onClick={() => void save()}>Save</Button>
          <Button size="sm" variant="outline" onClick={onClose}>Cancel</Button>
        </div>
      </CardContent>
    </Card>
  );
}

const lastMonths = (n: number) => {
  const now = new Date(Date.now() + 5.5 * 3_600_000);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    return { key: d.toISOString().slice(0, 7), label: d.toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }) };
  });
};

function AttendanceMonth({ unit }: WorkspaceCtx) {
  const months = useMemo(() => lastMonths(6), []);
  const [month, setMonth] = useState(months[0].key);
  const q = useQuery({
    queryKey: ["functional-units", "attendance-month", unit.id, month],
    queryFn: () => fuApi<{ month: string; rows: UnitMonthRow[] }>(`${UNIT_API}/attendance/month?unit=${unit.id}&month=${month}`),
  });
  const rows = q.data?.rows ?? [];
  const multiUnit = new Set(rows.map((r) => r.unitId)).size > 1;
  const label = months.find((m) => m.key === month)?.label ?? month;
  const exportXlsx = () => downloadTableXlsx({
    title: `${unit.name} - Attendance`, subtitle: label,
    headers: ["Name", "Employee ID", ...(multiUnit ? ["Unit"] : []), "College", "Department", "Days Counted", "Present", "Late", "Half Day", "Absent", "On Leave", "On Duty", "Holidays"],
    rows: rows.map((r) => [r.facultyName, r.employeeId ?? "", ...(multiUnit ? [r.unitName] : []), r.collegeName, r.department, r.totalDays, r.present, r.lateArrivals, r.halfDay, r.absent, r.onLeave, r.onDuty, r.holiday]),
  }, `${unit.code || unit.name}-attendance-${month}.xlsx`);
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">{label}</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          <select className={SELECT} value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
            {months.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
          <Button size="sm" variant="outline" disabled={rows.length === 0} onClick={() => void exportXlsx()}><Download className="mr-1 h-4 w-4" />Excel</Button>
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        {q.isLoading ? <div className="p-4"><Loading /></div> : q.error ? <p className="px-4 pb-4 text-sm text-destructive">{(q.error as Error).message}</p> : rows.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted-foreground">No faculty members in this unit.</p>
        ) : (
          <table className="w-full min-w-[900px] text-sm">
            <thead><tr className="border-b text-left text-muted-foreground">
              <th className="px-4 py-2">Name</th><th className="px-4 py-2">Employee ID</th>{multiUnit && <th className="px-4 py-2">Unit</th>}<th className="px-4 py-2">College</th>
              <th className="px-4 py-2 text-right">Days Counted</th><th className="px-4 py-2 text-right">Present</th><th className="px-4 py-2 text-right">Late</th><th className="px-4 py-2 text-right">Half Day</th>
              <th className="px-4 py-2 text-right">Absent</th><th className="px-4 py-2 text-right">On Leave</th><th className="px-4 py-2 text-right">On Duty</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.collegeId}_${r.facultyId}`} className="border-b last:border-0">
                  <td className="px-4 py-2 font-medium"><MemberLink uid={r.facultyId} collegeId={r.collegeId} name={r.facultyName} /></td><td className="px-4 py-2">{r.employeeId ?? "-"}</td>
                  {multiUnit && <td className="px-4 py-2">{r.unitName}</td>}<td className="px-4 py-2">{r.collegeName}</td>
                  <td className="px-4 py-2 text-right">{r.totalDays}</td><td className="px-4 py-2 text-right">{r.present}</td>
                  <td className={`px-4 py-2 text-right ${r.lateArrivals ? "text-amber-700" : ""}`}>{r.lateArrivals}</td><td className="px-4 py-2 text-right">{r.halfDay}</td>
                  <td className={`px-4 py-2 text-right ${r.absent ? "text-red-700" : ""}`}>{r.absent}</td><td className="px-4 py-2 text-right">{r.onLeave}</td><td className="px-4 py-2 text-right">{r.onDuty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

// ---------- Leave / Permissions (members' requests the unit head decides) ----------

export function UnitLeavePage() {
  return (
    <UnitWorkspace title="Leave Approvals" description="Leave requests of your unit's members. Your decision is final for standard leave; long leave and loss of pay go on to the member's Principal as usual.">
      {(ctx) => <LeaveInbox {...ctx} />}
    </UnitWorkspace>
  );
}

const LEAVE_STATUS: Record<string, string> = {
  PENDING_HOD: "Waiting for You", PENDING_ACCEPTANCE: "Waiting for Substitutes", APPROVED: "Approved", REJECTED: "Rejected",
  CANCELLED: "Cancelled", EXPIRED: "Expired", PENDING_PRINCIPAL: "With the Principal", PENDING_VICE_PRINCIPAL: "With the Principal / Vice Principal",
  PENDING_MANAGEMENT: "With Management", REVOKED: "Revoked",
};

const dayPart = (r: UnitLeaveRow) =>
  r.isHalfDay ? ` (${r.halfDaySession === "AN" ? "Afternoon" : "Forenoon"})` : `${r.firstDayHalf ? " from the afternoon" : ""}${r.lastDayHalf ? " to the forenoon" : ""}`;

function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string][]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {tabs.map(([k, label]) => (
        <button key={k} type="button" onClick={() => onChange(k)}
          className={`rounded-full border px-3 py-1 text-sm ${value === k ? "border-foreground bg-foreground text-background" : "bg-card"}`}>{label}</button>
      ))}
    </div>
  );
}

function LeaveInbox({ unit }: WorkspaceCtx) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["functional-units", "leave", unit.id], queryFn: () => fuApi<{ requests: UnitLeaveRow[] }>(`${UNIT_API}/leave?unit=${unit.id}`) });
  const [tab, setTab] = useState<"waiting" | "cover" | "decided">("waiting");
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [paid, setPaid] = useState<Record<string, boolean | undefined>>({});
  const [busy, setBusy] = useState<string | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.isError) return <p className="text-sm text-destructive">{(q.error as Error).message}</p>;
  const all = q.data?.requests ?? [];
  const lists = {
    waiting: all.filter((r) => r.status === "PENDING_HOD"),
    cover: all.filter((r) => r.status === "PENDING_ACCEPTANCE"),
    decided: all.filter((r) => r.status !== "PENDING_HOD" && r.status !== "PENDING_ACCEPTANCE"),
  };
  const decide = async (r: UnitLeaveRow, action: "APPROVE" | "REJECT") => {
    if (action === "REJECT" && !(remarks[r.id] ?? "").trim()) { toast({ title: "Enter a reason to reject.", variant: "destructive" }); return; }
    if (action === "APPROVE" && r.isOtherRequest && paid[r.id] === undefined) { toast({ title: "Select Paid or Unpaid before forwarding.", variant: "destructive" }); return; }
    setBusy(r.id);
    try {
      await fuApi(`${UNIT_API}/leave/${r.collegeId}/${r.id}`, "POST", { action, remarks: remarks[r.id] ?? "", ...(r.isOtherRequest ? { isPaidLeave: paid[r.id] } : {}) });
      toast({ title: action === "REJECT" ? "Leave rejected." : r.forwardToTitle ? `Leave forwarded to the ${r.forwardToTitle}.` : r.isOtherRequest ? "Leave forwarded to the Principal." : "Leave approved." });
      await qc.invalidateQueries({ queryKey: ["functional-units", "leave"] });
    } catch (e) { toast({ title: (e as Error).message, variant: "destructive" }); }
    finally { setBusy(null); }
  };
  const rows = lists[tab];
  return (
    <div className="space-y-4">
      <Tabs value={tab} onChange={setTab} tabs={[["waiting", `Waiting for You (${lists.waiting.length})`], ["cover", `Waiting for Substitutes (${lists.cover.length})`], ["decided", "Decided (60 days)"]]} />
      {rows.length === 0 ? <p className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{tab === "waiting" ? "No leave waiting for you." : "Nothing here."}</p> : rows.map((r) => (
        <Card key={`${r.collegeId}-${r.id}`}>
          <CardContent className="space-y-3 pt-6 text-sm">
            <div>
              <RequestHead name={r.employeeName} designation={r.requesterDesignation} department={[r.department, r.collegeName].filter(Boolean).join(" · ")}>
                <Badge variant="secondary">{r.isOtherRequest ? "Other" : r.leaveTypeCode ? (LEAVE_TYPE_LABELS as Record<string, string>)[r.leaveTypeCode] ?? r.leaveTypeCode : "Leave"}</Badge>
                <LeaveBalanceNote balance={r.leaveBalance} />
                <Badge variant={r.status === "PENDING_HOD" ? "default" : "outline"}>{LEAVE_STATUS[r.status] ?? r.status}</Badge>
              </RequestHead>
              <LeaveRows request={r} />
              {(dayPart(r) || r.unitName !== unit.name) && <p className="mt-1.5 text-xs text-muted-foreground">{[dayPart(r).trim(), r.unitName !== unit.name ? r.unitName : ""].filter(Boolean).join(" · ")}</p>}
            </div>
            <p className="text-muted-foreground">Reason: {r.reason}</p>
            {r.cover.length > 0 && <p className="text-xs text-muted-foreground">Cover: {r.cover.map((c) => `${c.kind} ${c.assigneeName} (${c.status === "ACCEPTED" ? "accepted" : c.status === "DECLINED" ? "declined" : "waiting"})`).join(", ")}</p>}
            {r.decision && <p className="text-xs">{r.decision.action === "APPROVED" ? "Approved" : "Rejected"} by {r.decision.byName}{r.decision.at ? ` on ${dmy(r.decision.at.slice(0, 10))}` : ""}{r.decision.remarks ? ` - ${r.decision.remarks}` : ""}</p>}
            {r.canDecide && (
              <div className="space-y-2 border-t pt-3">
                {r.isOtherRequest && (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-xs text-muted-foreground">&ldquo;Other&rdquo; leave goes to the {r.forwardToTitle ?? "Principal"} after you. Mark it:</span>
                    {([true, false] as const).map((v) => (
                      <label key={String(v)} className="flex items-center gap-1.5"><input type="radio" name={`paid-${r.id}`} checked={paid[r.id] === v} onChange={() => setPaid((p) => ({ ...p, [r.id]: v }))} />{v ? "Paid" : "Unpaid"}</label>
                    ))}
                  </div>
                )}
                <Input value={remarks[r.id] ?? ""} onChange={(e) => setRemarks((m) => ({ ...m, [r.id]: e.target.value }))} placeholder="Remarks (needed to reject)" />
                <div className="flex justify-end gap-2">
                  <Button variant="outline" size="sm" disabled={busy === r.id} onClick={() => decide(r, "REJECT")}><X className="mr-1 h-4 w-4" />Reject</Button>
                  <Button size="sm" disabled={busy === r.id} onClick={() => decide(r, "APPROVE")}><Check className="mr-1 h-4 w-4" />{r.forwardToTitle ? `Forward to ${r.forwardToTitle}` : r.isOtherRequest ? "Forward to Principal" : "Approve"}</Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
      <p className="text-xs text-muted-foreground">Leave cover (substitutes for their classes) is arranged in the member&apos;s own college as usual. Their HOD sees each request but can&apos;t decide it.</p>
    </div>
  );
}

export function UnitPermissionsPage() {
  return (
    <UnitWorkspace title="Permissions" description="Short permissions (late coming, early going) of your unit's members.">
      {(ctx) => <PermissionInbox {...ctx} />}
    </UnitWorkspace>
  );
}

function PermissionInbox({ unit }: WorkspaceCtx) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["functional-units", "permissions", unit.id], queryFn: () => fuApi<{ permissions: UnitPermissionRow[] }>(`${UNIT_API}/permissions?unit=${unit.id}`) });
  const [tab, setTab] = useState<"waiting" | "decided">("waiting");
  const [note, setNote] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.isError) return <p className="text-sm text-destructive">{(q.error as Error).message}</p>;
  const all = q.data?.permissions ?? [];
  const rows = tab === "waiting" ? all.filter((r) => r.status === "PENDING_HOD") : all.filter((r) => r.status !== "PENDING_HOD");
  const decide = async (r: UnitPermissionRow, action: "APPROVE" | "REJECT") => {
    if (action === "REJECT" && !(note[r.id] ?? "").trim()) { toast({ title: "Enter a reason to reject.", variant: "destructive" }); return; }
    setBusy(r.id);
    try {
      await fuApi(`${UNIT_API}/permissions/${r.collegeId}/${r.id}`, "POST", { action, note: note[r.id] ?? "" });
      toast({ title: action === "APPROVE" ? "Permission approved." : "Permission rejected." });
      await qc.invalidateQueries({ queryKey: ["functional-units", "permissions"] });
    } catch (e) { toast({ title: (e as Error).message, variant: "destructive" }); }
    finally { setBusy(null); }
  };
  const label = (s: string) => (s === "PENDING_HOD" ? "Waiting for You" : s === "APPROVED" ? "Approved" : s === "REJECTED" ? "Rejected" : s === "CANCELLED" ? "Cancelled" : s);
  return (
    <div className="space-y-4">
      <Tabs value={tab} onChange={setTab} tabs={[["waiting", `Waiting for You (${all.filter((r) => r.status === "PENDING_HOD").length})`], ["decided", "Decided (60 days)"]]} />
      {rows.length === 0 ? <p className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{tab === "waiting" ? "No permission waiting for you." : "Nothing here."}</p> : rows.map((r) => (
        <Card key={`${r.collegeId}-${r.id}`}>
          <CardContent className="flex flex-wrap items-center gap-3 pt-6 text-sm">
            <div className="min-w-0 basis-full space-y-0.5">
              <RequestHead name={r.employeeName} designation={r.requesterDesignation} department={[r.department, r.collegeName].filter(Boolean).join(" · ")}>
                <Badge variant="secondary">Permission</Badge>
              </RequestHead>
              <RequestRows periodLabel="Time of Permission" period={`${dmy(r.date)} · ${r.fromTime} - ${r.toTime} (${r.minutes} minutes)`} mobileNo={r.requesterMobileNo} />
              <p className="text-xs text-muted-foreground">{r.reason}</p>
              {r.decidedByName && <p className="text-xs">{label(r.status)} by {r.decidedByName}{r.decisionNote ? ` - ${r.decisionNote}` : ""}</p>}
            </div>
            {r.canDecide ? (
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <Input className="sm:w-56" value={note[r.id] ?? ""} onChange={(e) => setNote((m) => ({ ...m, [r.id]: e.target.value }))} placeholder="Note (needed to reject)" />
                <Button variant="outline" size="sm" disabled={busy === r.id} onClick={() => decide(r, "REJECT")}><X className="mr-1 h-4 w-4" />Reject</Button>
                <Button size="sm" disabled={busy === r.id} onClick={() => decide(r, "APPROVE")}><Check className="mr-1 h-4 w-4" />Approve</Button>
              </div>
            ) : <Badge variant="outline">{label(r.status)}</Badge>}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

// ---------- Settings (read only for a head) ----------

export function UnitSettingsPage() {
  return (
    <UnitWorkspace title="Unit Settings" description="The unit's working hours and place. The campus Administration sets them; sub-units follow their main unit.">
      {({ unit, units }) => {
        const main = unit.parentId ? units.find((u) => u.id === unit.parentId) ?? null : unit;
        const t = (main ?? unit).timings;
        const c = (main ?? unit).campusLocation;
        return (
          <Card>
            <CardContent className="grid gap-4 pt-6 text-sm sm:grid-cols-2">
              <div><p className="text-muted-foreground">Start Time</p><p className="font-medium">{t?.startTime ?? "Not set"}{t ? ` (grace ${t.graceMinutes} minutes)` : ""}</p></div>
              <div><p className="text-muted-foreground">End Time</p><p className="font-medium">{t?.endTime ?? "Not set"}</p></div>
              <div className="sm:col-span-2"><p className="text-muted-foreground">Check-In Area</p>
                <p className="font-medium">{c?.shape === "circle" ? `${c.latitude.toFixed(5)}, ${c.longitude.toFixed(5)} · ${c.radiusMeters} m around` : c ? "Set" : "Not set"}</p>
              </div>
              {unit.parentId && <p className="text-xs text-muted-foreground sm:col-span-2">{unit.name} works to {unit.parentName ?? "its main unit"}&apos;s hours and place.</p>}
            </CardContent>
          </Card>
        );
      }}
    </UnitWorkspace>
  );
}

