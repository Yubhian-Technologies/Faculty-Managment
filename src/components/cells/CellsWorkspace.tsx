"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, CalendarClock, CalendarDays, Clock, Layers, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/shared/EmptyState";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { toast } from "@/hooks/useToast";
import { useAuthStore } from "@/store/authStore";
import { CELL_EVENT_TYPES, STATUTORY_BODY_NAME, type CellEventRequest, type CellFormationRequest } from "@/lib/cells/types";
import type { CellView } from "@/lib/cells/service";
import { actOnEvent, actOnFormation, fetchCells, fetchMyForms, fetchOverseenForms, listEvents, listFormations, type Action } from "./api";
import type { FormView } from "@/lib/cells/registrationService";
import { RegistrationFormBuilder } from "./RegistrationFormBuilder";
import { RegistrationManagement } from "./RegistrationManagement";
import { CellEventForm } from "./CellEventForm";
import { CellFormationForm } from "./CellFormationForm";
import { CoordinatorManager } from "./CoordinatorManager";
import { CellCard, StatutoryBodyBanner } from "./CellCard";
import { FormationCard } from "./CellRequestCards";
import { EventListCard } from "./EventListCard";
import { istNow, phaseOf, type EventPhase } from "./eventStatus";
import { EventToolbar, type EventView } from "./EventToolbar";
import { EventCalendar } from "./EventCalendar";
import { EventCardSkeleton, ForumCardSkeleton, StatTilesSkeleton } from "./EventSkeletons";
import { EventOverview } from "./EventOverview";

// One workspace, composed per role:
//   faculty    - raise a cell request; as a Faculty Head name coordinators, raise college events and decide their coordinators' events;
//                as a coordinator raise events for their department
//   hod        - decide cell requests and department events of their departments
//   principal  - decide cell requests and whole-college events; department events are shown view only

type Mode = "faculty" | "hod" | "principal";
type Tab = "approvals" | "events" | "history" | "cells" | "requests";
type Pending = { kind: "formation" | "event"; id: string; action: Action; title: string } | null;
const VERB = { APPROVE: "Approve", REJECT: "Reject", CANCEL: "Withdraw" } as const;

export function CellsWorkspace({ mode, title, description }: { mode: Mode; title: string; description: string }) {
  const qc = useQueryClient();
  const uid = useAuthStore((s) => s.user?.uid) ?? "";
  const [tab, setTab] = useState<Tab>(mode === "faculty" ? "events" : "approvals");
  const [q, setQ] = useState("");
  const [statusF, setStatusF] = useState<"" | EventPhase>("");
  const [typeF, setTypeF] = useState("");
  const [view, setView] = useState<EventView>("list");
  const [createOpen, setCreateOpen] = useState(false);
  const [viewing, setViewing] = useState<CellEventRequest | null>(null);
  const [formationOpen, setFormationOpen] = useState(false);
  const [eventFor, setEventFor] = useState<{ cell: CellView; audience: "DEPARTMENT" | "COLLEGE" } | null>(null);
  const [managing, setManaging] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [building, setBuilding] = useState<CellEventRequest | null>(null);
  const [managingEvent, setManagingEvent] = useState<string | null>(null);
  const [remark, setRemark] = useState("");
  const [saving, setSaving] = useState(false);

  const cells = useQuery({ queryKey: ["cells"], queryFn: fetchCells, staleTime: 15_000 });
  const formationsInbox = useQuery({ queryKey: ["cell-formations", "inbox"], queryFn: () => listFormations("inbox"), staleTime: 15_000 });
  const formationsList = useQuery({ queryKey: ["cell-formations", mode === "faculty" ? "mine" : "all"], queryFn: () => listFormations(mode === "faculty" ? "mine" : "all"), staleTime: 15_000 });
  const eventsInbox = useQuery({ queryKey: ["cell-events", "inbox"], queryFn: () => listEvents("inbox"), staleTime: 15_000 });
  const eventsList = useQuery({ queryKey: ["cell-events", "visible"], queryFn: async () => {
    if (mode !== "faculty") {
      const [all, published] = await Promise.all([listEvents("all"), listEvents("published")]);
      const seen = new Set(all.map((r) => r.id));
      return [...all, ...published.filter((r) => !seen.has(r.id))].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    const [mine, all, published] = await Promise.all([listEvents("mine"), listEvents("all"), listEvents("published")]);
    const seen = new Set<string>();
    return [...mine, ...all, ...published].filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, staleTime: 15_000 });

  const forms = useQuery({ queryKey: ["cell-forms"], queryFn: mode === "faculty" ? fetchMyForms : fetchOverseenForms, staleTime: 15_000 });
  const formOf = (id: string): FormView | null => forms.data?.find((f) => f.eventId === id) ?? null;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["cell-forms"] }); void qc.invalidateQueries({ queryKey: ["cell-registrations"] }); void qc.invalidateQueries({ queryKey: ["cells"] }); void qc.invalidateQueries({ queryKey: ["cell-formations"] }); void qc.invalidateQueries({ queryKey: ["cell-events"] }); };
  const myCells = cells.data?.cells ?? [];
  const headCells = myCells.filter((c) => c.myRole === "HEAD");
  const inboxCount = (formationsInbox.data?.length ?? 0) + (eventsInbox.data?.length ?? 0);
  const managingCell = myCells.find((c) => c.id === managing) ?? null;

  const tabs = useMemo(() => [
    ...(mode !== "faculty" || headCells.length > 0 || inboxCount > 0 ? [{ key: "approvals", label: inboxCount ? `Approvals · ${inboxCount}` : "Approvals" }] : []),
    { key: "events", label: "Events" }, { key: "cells", label: "Forums" }, ...((forms.data?.length ?? 0) > 0 ? [{ key: "history", label: "History" }] : []), { key: "requests", label: mode === "faculty" ? "My Forum Requests" : "Forum Requests" },
  ], [mode, headCells.length, inboxCount, forms.data?.length]);
  const active = tabs.some((t) => t.key === tab) ? tab : "events";

  async function confirm() {
    if (!pending) return;
    if (pending.action === "REJECT" && !remark.trim()) { toast({ variant: "destructive", title: "Enter a reason to reject." }); return; }
    setSaving(true);
    try {
      await (pending.kind === "formation" ? actOnFormation(pending.id, pending.action, remark.trim() || undefined) : actOnEvent(pending.id, pending.action, remark.trim() || undefined));
      toast({ variant: "success", title: pending.action === "APPROVE" ? "Request approved." : pending.action === "REJECT" ? "Request rejected." : "Request withdrawn." });
      setPending(null); setRemark(""); refresh();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save the decision." });
    } finally {
      setSaving(false);
    }
  }

  /** Once approved, whoever raised the event (or the cell's Head) sets up and manages its registration. */
  const registrationFooter = (r: CellEventRequest) => {
    if (r.status !== "APPROVED") return undefined;
    if (mode !== "faculty") { // HOD / Principal: see who registered and attended, never change it
      const seen = formOf(r.id);
      return seen ? <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" onClick={() => setManagingEvent(r.id)}>Registrations ({seen.registeredCount})</Button></div> : undefined;
    }
    const manages = r.requesterUid === uid || myCells.some((c) => c.id === r.payload.cellId && c.myRole === "HEAD");
    const f = formOf(r.id);
    if (!manages) { // a department's coordinator: the registrations and attendance of their department's students
      return f && myCells.some((c) => c.id === r.payload.cellId && c.myRole === "COORDINATOR")
        ? <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" onClick={() => setManagingEvent(r.id)}>Registrations and Attendance</Button></div> : undefined;
    }
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={f ? "outline" : "default"} onClick={() => setBuilding(r)}>{f ? "Edit Registration Form" : "Set Up Registration"}</Button>
        {f && <Button size="sm" onClick={() => setManagingEvent(r.id)}>Registrations ({f.registeredCount})</Button>}
        {f && <span className="text-xs text-muted-foreground">{f.state === "SCHEDULED" ? "Scheduled" : f.state === "OPEN" ? "Open" : "Closed"} · closes {f.closeAt.slice(0, 10).split("-").reverse().join("/")} {f.closeAt.slice(11)}</span>}
      </div>
    );
  };
  const now = istNow();
  const eventCard = (r: CellEventRequest, inbox: boolean) => (
    <EventListCard key={r.id} request={r} payload={r.payload} phase={phaseOf(r, now)} form={formOf(r.id)} onView={() => setViewing(r)} canDecide={inbox} canCancel={r.requesterUid === uid} viewOnly={mode === "principal" && r.payload.audience === "DEPARTMENT"} footer={registrationFooter(r)}
      onAct={(a) => setPending({ kind: "event", id: r.id, action: a, title: r.payload.title })} />
  );
  // What this login can raise an event as: Head -> the whole college, coordinator -> their department.
  type CreateOption = { cell: CellView; audience: "DEPARTMENT" | "COLLEGE" };
  const createOptions: CreateOption[] = myCells.flatMap((c): CreateOption[] => c.myRole === "HEAD" ? [{ cell: c, audience: "COLLEGE" }] : c.myRole === "COORDINATOR" ? [{ cell: c, audience: "DEPARTMENT" }] : []);
  const startCreate = () => (createOptions.length === 1 ? setEventFor(createOptions[0]) : setCreateOpen(true));
  const allEvents = eventsList.data ?? [];
  const counts = { total: allEvents.length, upcoming: allEvents.filter((r) => phaseOf(r, now) === "UPCOMING").length, ongoing: allEvents.filter((r) => phaseOf(r, now) === "ONGOING").length, completed: allEvents.filter((r) => phaseOf(r, now) === "COMPLETED").length };
  const statsOf = (cellId: string) => { const mine = allEvents.filter((r) => r.payload.cellId === cellId && phaseOf(r, now) !== "CLOSED"); return { total: mine.length, upcoming: mine.filter((r) => ["UPCOMING", "ONGOING"].includes(phaseOf(r, now))).length }; };
  const needle = q.trim().toLowerCase();
  const shown = allEvents.filter((r) => (!statusF || phaseOf(r, now) === statusF) && (!typeF || r.payload.eventType === typeF)
    && (!needle || [r.payload.title, r.payload.description, r.payload.venue, r.payload.cellName].some((x) => x.toLowerCase().includes(needle))));
  const activeEvents = shown.filter((r) => ["PENDING", "UPCOMING", "ONGOING"].includes(phaseOf(r, now)));
  const completedEvents = shown.filter((r) => phaseOf(r, now) === "COMPLETED");
  const closedEvents = shown.filter((r) => phaseOf(r, now) === "CLOSED");
  const section = (icon: React.ReactNode, title: string, items: CellEventRequest[], muted?: boolean) => items.length === 0 ? null : (
    <section key={title} className="space-y-3">
      <h2 className={`flex items-center gap-2 border-b pb-2 text-lg font-semibold tracking-tight ${muted ? "text-muted-foreground" : ""}`}>{icon}{title}<span className="text-sm font-normal tabular-nums text-muted-foreground">{items.length}</span></h2>
      {items.map((r) => eventCard(r, false))}
    </section>
  );
  const formationCard = (r: CellFormationRequest, inbox: boolean) => (
    <FormationCard key={r.id} request={r} canDecide={inbox} canCancel={r.requesterUid === uid} onAct={(a) => setPending({ kind: "formation", id: r.id, action: a, title: r.payload.name })} />
  );

  // The registrations and attendance of an event are a screen of their own: the workspace swaps to it and back.
  if (managingEvent && formOf(managingEvent)) {
    return <RegistrationManagement form={formOf(managingEvent) as FormView} open onOpenChange={(o) => { if (!o) setManagingEvent(null); }} onChanged={refresh} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader title={title} description={description}
        actions={mode === "faculty" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => setFormationOpen(true)}><Layers className="mr-1.5 size-4" />Request a New Forum</Button>
            {createOptions.length > 0 && <Button onClick={startCreate}><Plus className="mr-1.5 size-4" />Create Event</Button>}
          </div>
        ) : undefined} />
      <SegmentedTabs options={tabs} value={active} onChange={(k) => setTab(k as Tab)} />

      {active === "approvals" && (
        <div className="space-y-3">
          {inboxCount === 0 && <EmptyState icon={<Layers className="size-6" />} title="Nothing is waiting for your decision" description="Forum requests and events that need you appear here." />}
          {(formationsInbox.data ?? []).map((r) => formationCard(r, true))}
          {(eventsInbox.data ?? []).map((r) => eventCard(r, true))}
        </div>
      )}

      {active === "cells" && (
        <div className="space-y-3">
          {cells.isLoading && <ForumCardSkeleton />}
          {!cells.isLoading && myCells.length === 0 && <EmptyState icon={<Layers className="size-6" />} title="No forums yet" description={mode === "faculty" ? `Request to establish a new forum under the ${STATUTORY_BODY_NAME}. Once approved, you will become its Faculty Head.` : `Forums approved under the ${STATUTORY_BODY_NAME} appear here.`} />}
          {myCells.length > 0 && <StatutoryBodyBanner cells={myCells.length} />}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {myCells.map((c) => (
              <CellCard key={c.id} cell={c} stats={statsOf(c.id)} onManage={() => setManaging(c.id)} onCollegeEvent={() => setEventFor({ cell: c, audience: "COLLEGE" })} onDepartmentEvent={() => setEventFor({ cell: c, audience: "DEPARTMENT" })} />
            ))}
          </div>
        </div>
      )}

      {active === "events" && (
        <div className="space-y-5">
          {eventsList.isLoading ? <StatTilesSkeleton /> : (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {([[CalendarDays, "Total Events", counts.total, ""], [CalendarClock, "Upcoming", counts.upcoming, "UPCOMING"], [Clock, "Ongoing", counts.ongoing, "ONGOING"], [CalendarCheck, "Completed", counts.completed, "COMPLETED"]] as const).map(([Ico, k, n, ph]) => (
                <button key={k} type="button" aria-pressed={statusF === ph} onClick={() => setStatusF(ph as "" | EventPhase)}
                  className={`flex items-center gap-3 rounded-xl border bg-muted p-4 text-left transition-colors hover:border-foreground/20 ${statusF === ph ? "border-primary" : ""}`}>
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><Ico className="size-5" /></span>
                  <span><span className="block text-2xl font-semibold leading-none tabular-nums">{n}</span><span className="mt-1 block text-xs text-muted-foreground">{k}</span></span>
                </button>
              ))}
            </div>
          )}
          <EventToolbar q={q} onQ={setQ} view={view} onView={setView} filters={[
            { label: "Filter by status", value: statusF, onChange: (v) => setStatusF(v as "" | EventPhase), allLabel: "All Status", options: [{ value: "PENDING", label: "Awaiting Approval" }, { value: "UPCOMING", label: "Upcoming" }, { value: "ONGOING", label: "Ongoing" }, { value: "COMPLETED", label: "Completed" }, { value: "CLOSED", label: "Rejected or Withdrawn" }] },
            { label: "Filter by type", value: typeF, onChange: setTypeF, allLabel: "All Types", options: CELL_EVENT_TYPES.map((t) => ({ value: t, label: t.charAt(0) + t.slice(1).toLowerCase() })) },
          ]} />
          {eventsList.isLoading && <EventCardSkeleton />}
          {eventsList.isError && <p className="text-sm text-destructive">Unable to load the events. Refresh the page; if it continues, contact the administrator.</p>}
          {!eventsList.isLoading && allEvents.length === 0 && <EmptyState icon={<CalendarDays className="size-6" />} title="No events yet" description="Events submitted for a forum appear here, along with their approval status." action={mode === "faculty" && createOptions.length > 0 ? <Button onClick={startCreate}><Plus className="mr-1.5 size-4" />Create Event</Button> : undefined} />}
          {allEvents.length > 0 && shown.length === 0 && <EmptyState title="No event matches" description="Change the search or the filters." action={<Button variant="outline" onClick={() => { setQ(""); setStatusF(""); setTypeF(""); }}>Clear Filters</Button>} />}
          {view === "calendar" && shown.length > 0 && <EventCalendar events={shown.map((r) => ({ id: r.id, title: r.payload.title, startAt: r.payload.startAt, endAt: r.payload.endAt, venue: r.payload.venue, phase: phaseOf(r, now) }))} onOpen={(id) => { const r = allEvents.find((x) => x.id === id); if (r) setViewing(r); }} />}
          {view === "list" && <>
          {section(<CalendarDays className="size-5 text-primary" />, "Active Events", activeEvents)}
          {section(<CalendarDays className="size-5" />, "Completed Events", completedEvents, true)}
          {section(<CalendarDays className="size-5" />, "Rejected or Withdrawn", closedEvents, true)}
          </>}
        </div>
      )}

      {active === "history" && (
        <div className="space-y-3">
          {(forms.data ?? []).filter((f) => f.state === "CLOSED" || f.event.endAt < new Date().toISOString().slice(0, 16)).map((f) => (
            <Card key={f.eventId}><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div><p className="font-semibold">{f.event.title}</p><p className="text-xs text-muted-foreground">{f.event.cellName} · {f.event.startAt.slice(0, 10).split("-").reverse().join("/")} · {f.event.venue}</p></div>
              <div className="flex items-center gap-3"><span className="text-sm"><span className="font-semibold">{f.registeredCount}</span> registered</span><Button size="sm" variant="outline" onClick={() => setManagingEvent(f.eventId)}>View Registrations</Button></div>
            </CardContent></Card>
          ))}
          {(forms.data ?? []).filter((f) => f.state === "CLOSED").length === 0 && <EmptyState title="No past events yet" description="Events whose registration has closed appear here with their registrations and attendance." />}
        </div>
      )}

      {active === "requests" && (
        <div className="space-y-3">
          {!formationsList.isLoading && (formationsList.data ?? []).length === 0 && <EmptyState title="No forum requests" description="Events submitted for a forum appear here, along with their approval status." />}
          {(formationsList.data ?? []).map((r) => formationCard(r, false))}
        </div>
      )}

      {viewing && <EventOverview payload={viewing.payload} phase={phaseOf(viewing, now)} form={formOf(viewing.id)} open onOpenChange={(o) => { if (!o) setViewing(null); }} cta={registrationFooter(viewing)} />}
      {building && <RegistrationFormBuilder request={building} existing={formOf(building.id)} open onOpenChange={(o) => { if (!o) setBuilding(null); }} onSaved={refresh} />}
      <CellFormationForm open={formationOpen} onOpenChange={setFormationOpen} onCreated={refresh} />
      {eventFor && <CellEventForm cell={eventFor.cell} audience={eventFor.audience} departments={cells.data?.departments ?? []} open onOpenChange={(o) => { if (!o) setEventFor(null); }} onCreated={refresh} />}
      {managingCell && <CoordinatorManager cell={managingCell} departments={cells.data?.departments ?? []} open onOpenChange={(o) => { if (!o) setManaging(null); }} onChanged={refresh} />}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Create Event</DialogTitle><DialogDescription>Choose the forum the event is for.</DialogDescription></DialogHeader>
          <div className="space-y-2">{createOptions.map((o) => (
            <button key={`${o.cell.id}-${o.audience}`} type="button" onClick={() => { setCreateOpen(false); setEventFor(o); }} className="flex w-full items-center justify-between gap-3 rounded-md border bg-card p-3 text-left transition-colors hover:border-foreground/20">
              <span className="min-w-0"><span className="block truncate text-sm font-medium">{o.cell.name}</span><span className="block text-xs text-muted-foreground">{o.audience === "COLLEGE" ? "Whole-college event" : "Department event"}</span></span>
              <Plus className="size-4 shrink-0 text-muted-foreground" />
            </button>
          ))}</div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!pending} onOpenChange={(o) => { if (!o) { setPending(null); setRemark(""); } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{pending ? `${VERB[pending.action]}: ${pending.title}` : ""}</DialogTitle>
            <DialogDescription>{pending?.action === "REJECT" ? "A reason is required. The person who raised it is told." : "Add a note if you wish."}</DialogDescription></DialogHeader>
          <div className="space-y-2"><Label>{pending?.action === "REJECT" ? "Reason" : "Note"}</Label><Textarea rows={3} maxLength={500} value={remark} onChange={(e) => setRemark(e.target.value)} /></div>
          <DialogFooter><Button variant="outline" onClick={() => setPending(null)} disabled={saving}>Cancel</Button><Button onClick={() => void confirm()} loading={saving}>{pending ? VERB[pending.action] : ""}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
