"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { Send, Inbox, CalendarDays, Plus, X, Pencil } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { EmptyState } from "@/components/shared/EmptyState";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FacultySearchSelect } from "@/components/timetable/FacultySearchSelect";
import { toast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { useWorkContext } from "@/hooks/useWorkContext";
import type { CourseYearTiming, DayOfWeek, FacultyAssignmentRequest, FacultyMember, RequestAllocation } from "@/types";
import { requestAllocations } from "@/lib/teaching/requestAllocations";
import { DAY_LABELS } from "@/types";

const WORKING_DAYS: DayOfWeek[] = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];

function ordinalYear(year: number) {
  const suffix = year === 1 ? "st" : year === 2 ? "nd" : year === 3 ? "rd" : "th";
  return `${year}${suffix} Year`;
}

function statusBadge(status: FacultyAssignmentRequest["status"]) {
  if (status === "ALLOCATED") return <Badge variant="approved">Allocated</Badge>;
  if (status === "DECLINED") return <Badge variant="rejected">Declined</Badge>;
  if (status === "REPLACED") return <Badge variant="secondary">Replaced</Badge>;
  return <Badge variant="modified">Pending</Badge>;
}

/** The request's own line: a lend, or a Replace Faculty request (who out, who in). */
function requestLine(r: FacultyAssignmentRequest, dir: "incoming" | "outgoing") {
  if (r.replaceAssignmentId) {
    const swap = `${r.proposedFacultyName ?? "a faculty member"} in place of ${r.replaceFromFacultyName || "the current faculty"}`;
    return dir === "incoming"
      ? `${r.requestedByName} (${r.requestingDepartment}) asked for ${swap}`
      : `Replace Faculty: ${swap} · Sent to ${r.targetDepartmentName}`;
  }
  if (r.status === "REPLACED") return `Allocated by ${r.targetDepartmentName} - the subject was later given to another faculty member`;
  return dir === "incoming"
    ? `${r.requestedByName} (${r.requestingDepartment}) asked ${r.targetDepartmentName}${/department$/i.test(r.targetDepartmentName) ? "" : " Department"} to allocate a faculty member`
    : `Sent to ${r.targetDepartmentName}`;
}

interface AssignmentRequestsPanelProps {
  /** Page title (the faculty menu calls it "Faculty Allocation Requests"). */
  title?: string;
  // Where "Place on timetable" (on an ALLOCATED incoming request) sends this
  // viewer - the HOD's own grid at /hod/timetable/... or a Timetable
  // Incharge's own equivalent under /panel or /college-staff (see
  // TimetableIncharge in src/types/core.ts). Kept as a prop rather than
  // hardcoded so this one component serves all three routes.
  timetableHrefFor: (r: FacultyAssignmentRequest) => string;
}

// Shared by hod/assignment-requests, panel/assignment-requests and
// college-staff/assignment-requests - an HOD and any Timetable Incharge for
// a department (any course-year, see isTimetableInchargeForDepartment) both
// fulfill/decline incoming requests and track their own outgoing ones the
// same way. The API (faculty-assignment-requests/route.ts GET,
// [id]/route.ts PATCH) already scopes what each caller can see/act on -
// this component has no role-specific logic of its own.
export function AssignmentRequestsPanel({ timetableHrefFor, title = "Faculty Allocation Requests" }: AssignmentRequestsPanelProps) {
  const { user } = useAuth();
  const { active: activeContext } = useWorkContext();
  const [requests, setRequests] = useState<FacultyAssignmentRequest[]>([]);
  const [faculty, setFaculty] = useState<FacultyMember[]>([]);
  // Faculty of each request's target department. The default list above follows
  // "Working as", so a request to another department the same HOD heads (IT -> CSBS)
  // needs that department's own roster.
  const [facultyByDept, setFacultyByDept] = useState<Record<string, FacultyMember[]>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [tab, setTab] = useState<"incoming" | "outgoing" | "completed">("incoming");
  const [pickedFaculty, setPickedFaculty] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Busy-periods builder (incoming, ALLOCATED requests) - lets the lending
  // side declare when the allocated faculty already has other classes,
  // instead of navigating away to place the timetable themselves (see
  // FacultyAssignmentRequest.busyPeriods and loadTimetableContext's merge of
  // it into busyFaculty). Only one request's builder is open at a time.
  // Keyed `${requestId}::${facultyId}` - a request can have several allocated faculty,
  // each with their own busy periods.
  const [busyBuilderOpenId, setBusyBuilderOpenId] = useState<string | null>(null);
  // The request whose "+ Add another faculty" picker is open.
  const [addingAnotherId, setAddingAnotherId] = useState<string | null>(null);
  // Which allocated faculty member is being swapped on a request: "reqId:facultyId" -> the new faculty id picked.
  const [changePick, setChangePick] = useState<Record<string, string>>({});
  const [changingKey, setChangingKey] = useState<string | null>(null);
  // Every year's own CourseYearTiming for the request's course, keyed by
  // request id - lets the Incharge pick a Year explicitly (defaulting to the
  // request's own) rather than being locked to whatever year the request
  // happens to be for, since the faculty's own busy commitment might need
  // checking against a different year's period count.
  const [timingsByRequest, setTimingsByRequest] = useState<Record<string, CourseYearTiming[]>>({});
  const [loadingTimingId, setLoadingTimingId] = useState<string | null>(null);
  const [busyDraftByRequest, setBusyDraftByRequest] = useState<Record<string, { day: DayOfWeek; period: number; year?: number }[]>>({});
  const [pickerDay, setPickerDay] = useState<DayOfWeek>("MON");
  const [pickerYear, setPickerYear] = useState(1);
  const [pickerPeriod, setPickerPeriod] = useState(1);
  const [busySavingId, setBusySavingId] = useState<string | null>(null); // composite key, like busyBuilderOpenId
  const [notifyingId, setNotifyingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const [reqRes, facRes] = await Promise.all([
        fetch("/api/college/faculty-assignment-requests"),
        // No scope=own here (deliberately) - that param strips out even true
        // sub-departments (see college/faculty/route.ts's own doc-comment),
        // which broke lending for any parent/organizer department (e.g.
        // "Basic Science") that never files faculty directly under its own
        // name, only under its sub-departments - the Allocate picker below
        // came back permanently empty for exactly the departments most likely
        // to be asked to lend someone. Omitting it still excludes a managed/
        // "core" branch's faculty (unconditional, regardless of this param) -
        // you're lending one of YOUR OWN faculty out (own department + true
        // sub-departments, the same tree canHodEditDepartment grants you),
        // never a managed branch's. Harmless no-op for a Timetable Incharge
        // caller, which is already restricted to its own department
        // regardless of this param.
        fetch("/api/college/faculty?availableOnly=true"),
      ]);
      const reqData = await reqRes.json() as { requests: FacultyAssignmentRequest[] };
      const facData = await facRes.json() as { faculty: FacultyMember[] };
      setRequests(reqData.requests ?? []);
      setFaculty(facData.faculty ?? []);
      const targetDepts = Array.from(new Set(
        (reqData.requests ?? []).filter((r) => r.incomingForMe ?? r.requestedBy !== user?.uid).map((r) => r.targetDepartmentName).filter(Boolean),
      ));
      if (user?.role === "HOD" && targetDepts.length > 0) {
        const entries = await Promise.all(targetDepts.map(async (dept) => {
          try {
            const res = await fetch(`/api/college/faculty?availableOnly=true&department=${encodeURIComponent(dept)}`);
            const d = await res.json() as { faculty?: FacultyMember[] };
            return [dept, d.faculty ?? []] as const;
          } catch { return [dept, null] as const; }
        }));
        setFacultyByDept(Object.fromEntries(entries.filter((e): e is readonly [string, FacultyMember[]] => e[1] !== null)));
      }
    } catch {
      toast({ variant: "destructive", title: "Unable to load faculty allocation requests" });
    } finally {
      setIsLoading(false);
    }
  }, [user?.uid, user?.role, activeContext]);

  useEffect(() => {
    // Awaited in a wrapper so load()'s setState calls aren't reachable
    // synchronously from the effect body (react-hooks/set-state-in-effect).
    void (async () => { await load(); })();
  }, [load]);

  // Finished: declined, or allocated and closed by the lending side (busy periods
  // shared + notified). Those live in their own tab so the other two only hold
  // requests that still need someone to act.
  const isCompleted = (r: FacultyAssignmentRequest) =>
    r.status === "DECLINED" || r.status === "REPLACED" || (r.status === "ALLOCATED" && !!r.busyClosed);
  // A request the viewer raised to another department they also head is BOTH: sent by them, and theirs to fulfil.
  const isIncoming = (r: FacultyAssignmentRequest) => r.incomingForMe ?? r.requestedBy !== user?.uid;
  // Who can be lent for a request: the department it was SENT TO only (an HOD of several
  // departments gets the target's own roster, not the one they happen to be working in).
  // A Timetable Incharge's own list is already just their department.
  const facultyFor = (r: FacultyAssignmentRequest): FacultyMember[] =>
    user?.role === "HOD" ? (facultyByDept[r.targetDepartmentName] ?? []) : faculty;
  const incoming = requests.filter((r) => isIncoming(r) && !isCompleted(r));
  const outgoing = requests.filter((r) => r.requestedBy === user?.uid && !isCompleted(r));
  const completed = requests.filter(isCompleted);

  async function handleAllocate(reqId: string, defaultFacultyId?: string) {
    const facultyId = pickedFaculty[reqId] || defaultFacultyId;
    if (!facultyId) {
      toast({ variant: "destructive", title: "Select a faculty member first." });
      return;
    }
    setBusyId(reqId);
    try {
      const res = await fetch(`/api/college/faculty-assignment-requests/${reqId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "allocate", facultyId }),
      });
      const json = await res.json() as { error?: string; overlaps?: string[] };
      if (!res.ok) throw new Error(json.error ?? "Unable to allocate");
      toast(defaultFacultyId
        ? {
          variant: "success", title: "Faculty replaced",
          description: (json.overlaps ?? []).length > 0
            ? `The timetable, attendance and marks moved to them. They also have a class at the same period number on ${json.overlaps!.join(", ")} - check it is not a clash.`
            : "The timetable, attendance and marks moved to them.",
        }
        : { variant: "success", title: "Faculty allocated", description: "Mark their busy periods, add another faculty if needed, then Notify department & close." });
      setPickedFaculty((p) => ({ ...p, [reqId]: "" }));
      setAddingAnotherId(null);
      await load();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to allocate" });
    } finally {
      setBusyId(null);
    }
  }

  async function handleChangeFaculty(reqId: string, fromFacultyId: string) {
    const key = `${reqId}:${fromFacultyId}`;
    const facultyId = changePick[key];
    if (!facultyId) {
      toast({ variant: "destructive", title: "Pick the new faculty member first" });
      return;
    }
    setBusyId(reqId);
    try {
      const res = await fetch(`/api/college/faculty-assignment-requests/${reqId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reallocate", fromFacultyId, facultyId }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to change faculty");
      toast({ variant: "success", title: "Faculty changed - timetable slots updated" });
      setChangingKey(null);
      await load();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to change faculty" });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDecline(reqId: string) {
    setBusyId(reqId);
    try {
      const res = await fetch(`/api/college/faculty-assignment-requests/${reqId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "decline" }),
      });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Request declined" });
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to decline" });
    } finally {
      setBusyId(null);
    }
  }

  const busyKey = (r: FacultyAssignmentRequest, a: RequestAllocation) => `${r.id}::${a.facultyId}`;

  /** Opens (or closes) one allocated faculty's busy-periods builder, lazily fetching that course-year's period times on first open. */
  async function toggleBusyBuilder(r: FacultyAssignmentRequest, a: RequestAllocation) {
    const key = busyKey(r, a);
    if (busyBuilderOpenId === key) {
      setBusyBuilderOpenId(null);
      return;
    }
    setBusyBuilderOpenId(key);
    setPickerDay("MON");
    setPickerYear(Number(r.year) || 1);
    setPickerPeriod(1);
    if (!(key in busyDraftByRequest)) {
      setBusyDraftByRequest((prev) => ({ ...prev, [key]: a.busyPeriods ?? [] }));
    }
    if (!(r.id in timingsByRequest)) {
      setLoadingTimingId(r.id);
      try {
        const res = await fetch(`/api/college/course-year-timings?courseId=${encodeURIComponent(r.courseId)}`);
        const data = await res.json() as { timings?: CourseYearTiming[] };
        setTimingsByRequest((prev) => ({ ...prev, [r.id]: data.timings ?? [] }));
      } catch {
        setTimingsByRequest((prev) => ({ ...prev, [r.id]: [] }));
      } finally {
        setLoadingTimingId(null);
      }
    }
  }

  /** Writes the full busy-periods list for one allocated faculty straight through - every add/remove below is saved immediately, no separate "Save" step. */
  async function persistBusyPeriods(r: FacultyAssignmentRequest, a: RequestAllocation, next: { day: DayOfWeek; period: number; year?: number }[]) {
    const key = busyKey(r, a);
    const previous = busyDraftByRequest[key] ?? [];
    setBusyDraftByRequest((prev) => ({ ...prev, [key]: next }));
    setBusySavingId(key);
    try {
      const res = await fetch(`/api/college/faculty-assignment-requests/${r.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_busy_periods", facultyId: a.facultyId, busyPeriods: next }),
      });
      const json = await res.json() as { error?: string; busyPeriods?: { day: DayOfWeek; period: number; year?: number }[]; conflicts?: string[] };
      if (!res.ok) throw new Error(json.error ?? "Unable to update busy periods");
      if (json.conflicts?.length) {
        toast({ variant: "destructive", title: `Clashes with ${r.requestingDepartment}'s timetable: ${json.conflicts.join(", ")}`, description: "They have been notified to move it." });
      }
      if (json.busyPeriods) setBusyDraftByRequest((prev) => ({ ...prev, [key]: json.busyPeriods! }));
    } catch (err) {
      setBusyDraftByRequest((prev) => ({ ...prev, [key]: previous }));
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to update busy periods" });
    } finally {
      setBusySavingId(null);
    }
  }

  function addBusyPeriod(r: FacultyAssignmentRequest, a: RequestAllocation) {
    const current = busyDraftByRequest[busyKey(r, a)] ?? [];
    if (current.some((bp) => bp.day === pickerDay && bp.period === pickerPeriod && bp.year === pickerYear)) return;
    void persistBusyPeriods(r, a, [...current, { day: pickerDay, period: pickerPeriod, year: pickerYear }]);
  }

  function removeBusyPeriod(r: FacultyAssignmentRequest, a: RequestAllocation, idx: number) {
    void persistBusyPeriods(r, a, (busyDraftByRequest[busyKey(r, a)] ?? []).filter((_, i) => i !== idx));
  }

  /** The lending side's own "ready to schedule" nudge - see the route's own doc-comment on notify_timetable_updated. */
  async function handleNotify(r: FacultyAssignmentRequest) {
    setNotifyingId(r.id);
    try {
      const res = await fetch(`/api/college/faculty-assignment-requests/${r.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "notify_timetable_updated" }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to notify");
      toast({ variant: "success", title: "Requesting department notified - closed" });
      setBusyBuilderOpenId(null);
      await load();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to notify" });
    } finally {
      setNotifyingId(null);
    }
  }

  /** Edit after close: reopens the request (view-only until now) so busy periods can change or another faculty can be added - Notify & close again when done. */
  async function handleEdit(r: FacultyAssignmentRequest) {
    setNotifyingId(r.id);
    try {
      const res = await fetch(`/api/college/faculty-assignment-requests/${r.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reopen_busy_periods" }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to reopen");
      // Drop any cached drafts for this request so each builder re-reads what was saved.
      setBusyDraftByRequest((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !k.startsWith(`${r.id}::`))));
      await load();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to reopen" });
    } finally {
      setNotifyingId(null);
    }
  }

  const visible = tab === "incoming" ? incoming : tab === "outgoing" ? outgoing : completed;

  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        description="Request another department to allocate a faculty member for a subject you cannot staff, or fulfil faculty requests received from other departments."
      />

      <SegmentedTabs
        value={tab}
        onChange={(k) => setTab(k as "incoming" | "outgoing" | "completed")}
        options={[
          { key: "incoming", label: `Requests Received (${incoming.length})` },
          { key: "outgoing", label: `Requests Sent (${outgoing.length})` },
          { key: "completed", label: `Completed Requests (${completed.length})` },
        ]}
      />

      {isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => <div key={i} className="h-24 rounded-lg border bg-muted/30 animate-pulse" />)}
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={tab === "outgoing" ? <Send className="h-8 w-8" /> : <Inbox className="h-8 w-8" />}
          title={tab === "incoming" ? "No requests to your department yet" : tab === "outgoing" ? "You haven't requested any faculty yet" : "Nothing completed yet"}
          description={
            tab === "incoming"
              ? "When another department needs a faculty member for a shared subject, it'll show up here."
              : tab === "outgoing"
                ? "Send one from the Teaching Assignments page when your own faculty pool has nobody free for a subject."
                : "Requests that are declined, or allocated and closed, move here."
          }
        />
      ) : (
        <div className="space-y-3">
          {visible.map((r) => {
            // Which side THIS request is on for the viewer - the Completed tab
            // mixes both directions, so it can't come from the active tab.
            const dir = tab === "incoming" ? "incoming" : tab === "outgoing" ? "outgoing" : isIncoming(r) ? "incoming" : "outgoing";
            return (
            <Card key={r.id}>
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <p className="font-medium text-sm">
                      {r.subjectName} <span className="text-muted-foreground">({r.subjectCode})</span>
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {r.courseName} · {ordinalYear(r.year)} · Section {r.sectionName} · {r.hoursPerWeek} hrs/wk
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">{requestLine(r, dir)}</p>
                    {r.reason && <p className="text-xs text-muted-foreground mt-0.5">Reason: {r.reason}</p>}
                  </div>
                  {statusBadge(r.status)}
                </div>

                {/* A Replace Faculty request: the existing periods moved with the assignment, so there is no busy-periods step. */}
                {r.status === "ALLOCATED" && r.replaceAssignmentId && (
                  <p className="text-xs text-muted-foreground">
                    Now taught by <span className="text-foreground font-medium">{requestAllocations(r).map((x) => x.facultyName).join(", ")}</span>
                    {" "}in place of {r.replaceFromFacultyName || "the earlier faculty"}. The timetable, attendance and marks moved with the subject.
                  </p>
                )}

                {r.status === "ALLOCATED" && !r.replaceAssignmentId && (() => {
                  const allocs = requestAllocations(r);
                  const takenIds = new Set(allocs.map((x) => x.facultyId));
                  const pickable = facultyFor(r).filter((f) => !takenIds.has(f.id));
                  return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <p className="text-xs text-muted-foreground">
                        Allocated ({allocs.length}): <span className="text-foreground font-medium">{allocs.map((x) => x.facultyName).join(", ")}</span>
                        {dir === "outgoing" && (r.busyClosed
                          ? ". The allocating department has shared the busy periods, so you can place it on your own Timetable page."
                          : ` - waiting for ${r.targetDepartmentName} to share the busy periods and notify you; you can place it on your Timetable page after that`)}
                      </p>
                      {/* The lending side never places the requester's periods
                          themselves - they allocate one or more faculty, declare
                          when each is already busy, and close ONCE; only then does
                          the requester place the subject via their own Timetable
                          page's "Add a subject" flow, blocked from those cells. */}
                      {dir === "incoming" ? (
                        r.busyClosed ? (
                          <div className="flex items-center gap-2">
                            <Badge variant="approved">Closed</Badge>
                            <Button size="sm" variant="outline" loading={notifyingId === r.id} onClick={() => void handleEdit(r)}>
                              <Pencil className="h-3.5 w-3.5 mr-1.5" />Edit
                            </Button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <Button size="sm" variant="outline" onClick={() => setAddingAnotherId(addingAnotherId === r.id ? null : r.id)}>
                              <Plus className="h-3.5 w-3.5 mr-1.5" />Add another faculty
                            </Button>
                            <Button size="sm" loading={notifyingId === r.id} onClick={() => void handleNotify(r)}>
                              <Send className="h-3.5 w-3.5 mr-1.5" />Notify department &amp; close
                            </Button>
                          </div>
                        )
                      ) : r.busyClosed ? (
                        <Button size="sm" variant="outline" asChild>
                          <Link href={timetableHrefFor(r)}>
                            <CalendarDays className="h-3.5 w-3.5 mr-1.5" />Place on your timetable
                          </Link>
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" disabled title={`Available once ${r.targetDepartmentName} notifies you`}>
                          <CalendarDays className="h-3.5 w-3.5 mr-1.5" />Place on your timetable
                        </Button>
                      )}
                    </div>

                    {/* The requesting department only gets to place these once this is closed. */}
                    {dir === "incoming" && !r.busyClosed && (
                      <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        {r.requestingDepartment} cannot see {allocs.length === 1 ? "this subject" : "these faculty"} in their timetable yet. Mark any busy periods
                        {allocs.length > 1 ? " for each faculty" : ""}, then press <strong>Notify department &amp; close</strong> - until then it stays waiting.
                      </p>
                    )}

                    {dir === "incoming" && !r.busyClosed && addingAnotherId === r.id && (
                      <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/20 p-3">
                        <FacultySearchSelect
                          faculty={pickable}
                          showLoad
                          value={pickedFaculty[r.id] ?? ""}
                          onValueChange={(v) => setPickedFaculty((p) => ({ ...p, [r.id]: v }))}
                          placeholder={pickable.length ? "Select another faculty" : "No other faculty available"}
                        />
                        <Button size="sm" loading={busyId === r.id} disabled={!pickedFaculty[r.id]} onClick={() => void handleAllocate(r.id)}>
                          Allocate
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setAddingAnotherId(null)}>Cancel</Button>
                      </div>
                    )}

                    {allocs.map((a) => {
                      const key = busyKey(r, a);
                      const mine = a.busyPeriods ?? [];
                      return (
                        <div key={a.facultyId} className="rounded-md border bg-muted/20 p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <p className="text-xs font-medium">
                              {a.facultyName || "Faculty"}
                              <span className="ml-2 font-normal text-muted-foreground">
                                {mine.length === 0 ? "No Busy Periods" : `${mine.length} busy period${mine.length === 1 ? "" : "s"}`}
                              </span>
                            </p>
                            {dir === "incoming" && (
                              <Button size="sm" variant="outline" onClick={() => setChangingKey(changingKey === `${r.id}:${a.facultyId}` ? null : `${r.id}:${a.facultyId}`)}>
                                <Pencil className="h-3.5 w-3.5 mr-1.5" />Change faculty
                              </Button>
                            )}
                            {dir === "incoming" && !r.busyClosed && (
                              <Button size="sm" variant="outline" onClick={() => void toggleBusyBuilder(r, a)}>
                                <CalendarDays className="h-3.5 w-3.5 mr-1.5" />
                                {busyBuilderOpenId === key ? "Hide" : "Mark busy periods"}
                              </Button>
                            )}
                          </div>

                          {dir === "incoming" && changingKey === `${r.id}:${a.facultyId}` && (
                            <div className="flex flex-wrap items-center gap-2">
                              <FacultySearchSelect
                                faculty={pickable}
                                showLoad
                                value={changePick[`${r.id}:${a.facultyId}`] ?? ""}
                                onValueChange={(v) => setChangePick((p) => ({ ...p, [`${r.id}:${a.facultyId}`]: v }))}
                                placeholder={pickable.length ? "Select the new faculty" : "No other faculty available"}
                              />
                              <Button size="sm" loading={busyId === r.id} disabled={!changePick[`${r.id}:${a.facultyId}`]} onClick={() => void handleChangeFaculty(r.id, a.facultyId)}>
                                Save new faculty
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setChangingKey(null)}>Cancel</Button>
                            </div>
                          )}

                          {/* View: what was declared. Read-only once closed (and for the
                              requesting side), editable only through the builder below. */}
                          {(r.busyClosed || dir === "outgoing") && (
                            mine.length === 0 ? (
                              <p className="text-xs text-muted-foreground">The faculty member is available for all periods.</p>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {mine.map((bp) => (
                                  <span key={`${bp.day}_${bp.period}_${bp.year ?? ""}`} className="rounded-full border bg-background px-2 py-1 text-[11px]">
                                    {bp.year ? `${ordinalYear(bp.year)} · ` : ""}{DAY_LABELS[bp.day]} P{bp.period}
                                  </span>
                                ))}
                              </div>
                            )
                          )}

                          {dir === "incoming" && !r.busyClosed && busyBuilderOpenId === key && (() => {
                            const activeTiming = (timingsByRequest[r.id] ?? []).find((t) => Number(t.year) === pickerYear) ?? null;
                            const saving = busySavingId === key;
                            const draft = busyDraftByRequest[key] ?? mine;
                            return (
                              <div className="space-y-3 border-t pt-3">
                                <p className="text-xs text-muted-foreground">
                                  Mark when {a.facultyName || "this faculty"} already has other classes, by Year, Day
                                  and Period - each one saves immediately. {r.requestingDepartment} will be blocked from
                                  placing this subject at any period marked busy here. When every faculty is done, use Notify
                                  department &amp; close once so they know to go add it to their timetable.
                                </p>

                                <div className="flex flex-wrap items-end gap-2">
                                  <div className="space-y-1">
                                    <p className="text-[11px] text-muted-foreground">Year</p>
                                    <Select
                                      value={String(pickerYear)}
                                      onValueChange={(v) => { setPickerYear(Number(v)); setPickerPeriod(1); }}
                                    >
                                      <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                                      <SelectContent>
                                        {/* The years this course has timings for, plus the request's own year - never an assumed 1-4. */}
                                        {Array.from(new Set([...(timingsByRequest[r.id] ?? []).map((t) => Number(t.year)).filter(Boolean), r.year]))
                                          .sort((x, y) => x - y)
                                          .map((y) => <SelectItem key={y} value={String(y)}>{ordinalYear(y)}</SelectItem>)}
                                      </SelectContent>
                                    </Select>
                                  </div>
                                  <div className="space-y-1">
                                    <p className="text-[11px] text-muted-foreground">Day</p>
                                    <Select value={pickerDay} onValueChange={(v) => setPickerDay(v as DayOfWeek)}>
                                      <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                                      <SelectContent>
                                        {WORKING_DAYS.map((d) => <SelectItem key={d} value={d}>{DAY_LABELS[d]}</SelectItem>)}
                                      </SelectContent>
                                    </Select>
                                  </div>
                                  <div className="space-y-1">
                                    <p className="text-[11px] text-muted-foreground">Period</p>
                                    <Select
                                      value={String(pickerPeriod)}
                                      onValueChange={(v) => setPickerPeriod(Number(v))}
                                      disabled={!activeTiming}
                                    >
                                      <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
                                      <SelectContent>
                                        {Array.from({ length: activeTiming?.numberOfPeriods ?? 0 }, (_, i) => i + 1).map((p) => (
                                          <SelectItem key={p} value={String(p)}>
                                            P{p}{(() => { const t = activeTiming?.periods?.find((x) => x.period === p); return t ? ` (${t.startTime}-${t.endTime})` : ""; })()}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </div>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    loading={saving}
                                    disabled={!activeTiming || saving}
                                    onClick={() => addBusyPeriod(r, a)}
                                  >
                                    <Plus className="h-3.5 w-3.5 mr-1" />Add
                                  </Button>
                                </div>
                                {!activeTiming && (
                                  <p className="text-xs text-muted-foreground">
                                    {loadingTimingId === r.id ? "Loading…" : `${ordinalYear(pickerYear)} has no period timings configured yet.`}
                                  </p>
                                )}

                                {draft.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {draft.map((bp, idx) => (
                                      <span
                                        key={`${bp.day}_${bp.period}_${bp.year ?? ""}`}
                                        className="inline-flex items-center gap-1 rounded-full border bg-background px-2 py-1 text-[11px]"
                                      >
                                        {bp.year ? `${ordinalYear(bp.year)} · ` : ""}{DAY_LABELS[bp.day]} P{bp.period}
                                        <button
                                          type="button"
                                          disabled={saving}
                                          onClick={() => removeBusyPeriod(r, a, idx)}
                                          className="text-muted-foreground hover:text-destructive disabled:opacity-50"
                                          aria-label={`Remove ${DAY_LABELS[bp.day]} period ${bp.period}`}
                                        >
                                          <X className="h-3 w-3" />
                                        </button>
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })}
                  </div>
                  );
                })()}
                {r.status === "DECLINED" && r.declineReason && (
                  <p className="text-xs text-muted-foreground">Reason: {r.declineReason}</p>
                )}

                {dir === "incoming" && r.status === "PENDING" && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {/* A Replace Faculty request comes with the faculty the requester named, picked by default. */}
                    <FacultySearchSelect
                      faculty={facultyFor(r)}
                      showLoad
                      value={pickedFaculty[r.id] || r.proposedFacultyId || ""}
                      onValueChange={(v) => setPickedFaculty((p) => ({ ...p, [r.id]: v }))}
                      placeholder={facultyFor(r).length ? "Select faculty" : "No faculty in your department"}
                    />
                    <Button size="sm" loading={busyId === r.id} onClick={() => void handleAllocate(r.id, r.proposedFacultyId)}>
                      {r.replaceAssignmentId ? "Accept" : "Allocate"}
                    </Button>
                    <Button size="sm" variant="outline" disabled={busyId === r.id} onClick={() => void handleDecline(r.id)}>
                      Decline
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
