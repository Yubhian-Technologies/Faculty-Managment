"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, CalendarClock, CalendarDays, CheckCircle2, Clock, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/EmptyState";
import { PageHeader } from "@/components/shared/PageHeader";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { CELL_EVENT_TYPES } from "@/lib/cells/types";
import { seatsLeftOf } from "@/lib/cells/registration";
import type { StudentEventView } from "@/lib/cells/registrationService";
import { fetchStudentEventList, fetchStudentForm, submitStudentRegistration } from "./api";
import { EventListCard } from "./EventListCard";
import { istNow, phaseOfPayload } from "./eventStatus";
import { EventToolbar, type EventView } from "./EventToolbar";
import { EventCalendar } from "./EventCalendar";
import { EventCardSkeleton, StatTilesSkeleton } from "./EventSkeletons";
import { EventOverview } from "./EventOverview";
import { RegistrationFormFill } from "./RegistrationFormFill";
import { THEMES } from "./formTheme";

// The student's page: every event of the college open to their year and department. Each has a full overview; where registration
// is open they register here, with their details filled in from their own record and only the coordinator's questions to answer.


export function StudentCells() {
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [viewing, setViewing] = useState<StudentEventView | null>(null);
  const [saving, setSaving] = useState(false);
  const [recorded, setRecorded] = useState(false);
  const [q, setQ] = useState("");
  const [typeF, setTypeF] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [view, setView] = useState<EventView>("list");
  const list = useQuery({ queryKey: ["student-cells", "all"], queryFn: fetchStudentEventList, staleTime: 15_000 });
  const detail = useQuery({ queryKey: ["student-cell", openId], queryFn: () => fetchStudentForm(openId as string), enabled: !!openId });

  async function register(answers: Record<string, string | string[]>) {
    if (!openId) return;
    setSaving(true);
    try {
      await submitStudentRegistration(openId, answers);
      toast({ variant: "success", title: detail.data?.registration ? "Registration updated." : "Registered for the event." });
      setRecorded(true);
      await Promise.all([qc.invalidateQueries({ queryKey: ["student-cells"] }), qc.invalidateQueries({ queryKey: ["student-cell", openId] })]);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to register." });
    } finally { setSaving(false); }
  }

  const closeForm = () => { setOpenId(null); setRecorded(false); };
  // The registration form takes the whole screen while it is open (Escape closes it) and the page behind it stays put.
  useEffect(() => {
    if (!openId) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpenId(null); setRecorded(false); } };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", onKey); };
  }, [openId]);

  const now = istNow();
  const all = list.data ?? [];
  const needle = q.trim().toLowerCase();
  const shown = all.filter((e) => (!typeF || e.payload.eventType === typeF) && (!onlyOpen || e.form?.state === "OPEN")
    && (!needle || [e.payload.title, e.payload.description, e.payload.venue, e.payload.cellName].some((x) => x.toLowerCase().includes(needle))));
  const phase = (e: StudentEventView) => phaseOfPayload(e.payload, now);
  const active = shown.filter((e) => phase(e) !== "COMPLETED").sort((a, b) => a.payload.startAt.localeCompare(b.payload.startAt));
  const completed = shown.filter((e) => phase(e) === "COMPLETED");
  const counts = { total: all.length, open: all.filter((e) => e.form?.state === "OPEN").length, upcoming: all.filter((e) => phase(e) === "UPCOMING").length, registered: all.filter((e) => e.registered).length };

  // A full event is said so up front: no Register button, and the form is never opened for someone who cannot get a seat.
  const registerButton = (e: StudentEventView) => e.form?.state === "OPEN" && seatsLeftOf(e.form) === 0 && !e.registered
    ? <Button size="sm" variant="outline" disabled className="border-red-200 bg-red-50 text-red-800 disabled:opacity-100">Event Full</Button>
    : e.form?.state === "OPEN"
    ? <Button size="sm" onClick={() => { setViewing(null); setRecorded(false); setOpenId(e.id); }}>{e.registered ? "View or Change Registration" : "Register"}</Button> : undefined;
  const card = (e: StudentEventView) => (
    <EventListCard key={e.id} payload={e.payload} phase={phase(e)} form={e.form} registered={e.registered} onView={() => setViewing(e)} footer={registerButton(e)} />
  );
  const section = (icon: React.ReactNode, title: string, items: StudentEventView[], muted?: boolean) => items.length === 0 ? null : (
    <section key={title} className="space-y-3"><h2 className={`flex items-center gap-2 border-b pb-2 text-lg font-semibold tracking-tight ${muted ? "text-muted-foreground" : ""}`}>{icon}{title}<span className="text-sm font-normal tabular-nums text-muted-foreground">{items.length}</span></h2>{items.map(card)}</section>
  );

  return (
    <div className="space-y-5">
      <PageHeader title="Event Registration" description="View all events and activities for your year and department. Register for events with open registration." />
      {list.isLoading ? <StatTilesSkeleton /> : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {([[CalendarDays, "Events", counts.total], [Clock, "Registration Open", counts.open], [CalendarClock, "Upcoming", counts.upcoming], [CalendarCheck, "You Registered", counts.registered]] as const).map(([Ico, k, n]) => (
            <div key={k} className="flex items-center gap-3 rounded-xl border bg-muted p-4">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><Ico className="size-5" /></span>
              <span><span className="block text-2xl font-semibold leading-none tabular-nums">{n}</span><span className="mt-1 block text-xs text-muted-foreground">{k}</span></span>
            </div>
          ))}
        </div>
      )}
      <EventToolbar q={q} onQ={setQ} view={view} onView={setView} filters={[
        { label: "Filter by registration", value: onlyOpen ? "open" : "", onChange: (v) => setOnlyOpen(v === "open"), allLabel: "All Events", options: [{ value: "open", label: "Registration Open" }] },
        { label: "Filter by type", value: typeF, onChange: setTypeF, allLabel: "All Types", options: CELL_EVENT_TYPES.map((t) => ({ value: t, label: t.charAt(0) + t.slice(1).toLowerCase() })) },
      ]} />

      {list.isLoading && <EventCardSkeleton />}
      {list.isError && <p className="text-sm text-destructive">{list.error instanceof Error ? list.error.message : "Unable to load the events."}</p>}
      {!list.isLoading && !list.isError && all.length === 0 && <EmptyState icon={<CalendarDays className="size-6" />} title="No events yet" description="Events for your year and department appear here once they are approved." />}
      {all.length > 0 && shown.length === 0 && <EmptyState title="No event matches" description="Change the search or the filters." action={<Button variant="outline" onClick={() => { setQ(""); setTypeF(""); setOnlyOpen(false); }}>Clear Filters</Button>} />}
      {view === "calendar" && shown.length > 0 && <EventCalendar events={shown.map((e) => ({ id: e.id, title: e.payload.title, startAt: e.payload.startAt, endAt: e.payload.endAt, venue: e.payload.venue, phase: phase(e) }))} onOpen={(id) => { const e = all.find((x) => x.id === id); if (e) setViewing(e); }} />}
      {view === "list" && <>
      {section(<CalendarDays className="size-5 text-primary" />, "Active Events", active)}
      {section(<CheckCircle2 className="size-5" />, "Completed Events", completed, true)}
      </>}

      {viewing && <EventOverview payload={viewing.payload} phase={phase(viewing)} form={viewing.form} registered={viewing.registered} open onOpenChange={(o) => { if (!o) setViewing(null); }} cta={registerButton(viewing)} />}

      {openId && (() => {
        const f = detail.data?.form;
        const th = THEMES[f?.theme ?? "indigo"];
        return (
          <div className={`fixed inset-0 z-[60] overflow-y-auto ${th.soft}`} role="dialog" aria-modal="true" aria-label="Registration form">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b bg-card/90 px-4 py-2.5 backdrop-blur sm:px-6">
              <p className="min-w-0 truncate text-sm font-medium">{f?.event.title ?? "Registration"}<span className="font-normal text-muted-foreground">{f ? ` · ${f.event.cellName}` : ""}</span></p>
              <Button type="button" variant="ghost" size="icon" aria-label="Close the form" onClick={closeForm}><X className="size-5" /></Button>
            </div>
            <div className="mx-auto w-full max-w-[800px] space-y-3 px-3 py-6 sm:py-8">
              {detail.isLoading && <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">Loading the form...</p>}
              {detail.isError && <p className="rounded-xl border bg-card p-6 text-sm text-destructive">{detail.error instanceof Error ? detail.error.message : "Unable to load the form."}</p>}
              {detail.data?.slot && (
                <p className="rounded-xl border border-primary/20 bg-primary/10 px-4 py-3 text-sm text-primary"><span className="font-medium">Your slot:</span> {dmy(detail.data.slot.startAt.slice(0, 10))}, {detail.data.slot.startAt.slice(11)} to {detail.data.slot.endAt.slice(11)} ({detail.data.slot.name}). Be at the event for your slot.</p>
              )}
              {detail.data && recorded && (
                <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
                  <div className={`h-3 ${th.bar}`} />
                  <div className="space-y-4 px-6 py-8 text-center">
                    <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-green-200 bg-green-50 text-green-800"><CheckCircle2 className="h-8 w-8" /></span>
                    <div className="space-y-1"><h2 className="text-2xl font-normal">You are registered</h2><p className="text-sm text-muted-foreground">Your response to {detail.data.form.title || detail.data.form.event.title} has been recorded.</p></div>
                    <div className="flex flex-wrap justify-center gap-2 pt-1"><Button type="button" variant="outline" onClick={() => setRecorded(false)}>Edit Your Response</Button><Button type="button" className={th.solid} onClick={closeForm}>Done</Button></div>
                  </div>
                </div>
              )}
              {detail.data && !recorded && !detail.data.registration && seatsLeftOf(detail.data.form) === 0 && (
                <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
                  <div className="h-3 bg-red-600" />
                  <div className="space-y-3 px-6 py-8 text-center">
                    <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-red-200 bg-red-50 text-red-800"><Users className="h-7 w-7" /></span>
                    <div className="space-y-1"><h2 className="text-2xl font-normal">This event is full</h2><p className="text-sm text-muted-foreground">All seats for {detail.data.form.title || detail.data.form.event.title} are taken, so registration has closed.</p></div>
                    <Button type="button" variant="outline" onClick={closeForm}>Back to Events</Button>
                  </div>
                </div>
              )}
              {detail.data && !recorded && (detail.data.registration || seatsLeftOf(detail.data.form) !== 0) && (
                <RegistrationFormFill key={detail.data.registration?.updatedAt ?? "new"} title={detail.data.form.title || detail.data.form.event.title} description={detail.data.form.description} theme={detail.data.form.theme} headerImageUrl={detail.data.form.headerImageUrl} fields={detail.data.form.fields} autoFields={detail.data.form.autoFields} profile={detail.data.profile}
                  initial={detail.data.registration?.answers} seatsLeft={detail.data.registration ? null : seatsLeftOf(detail.data.form)} submitting={saving} submitLabel={detail.data.registration ? "Update Registration" : "Register"} onSubmit={(a) => void register(a)} />
              )}
              <p className="pb-4 text-center text-xs text-muted-foreground">Your answers are sent to the event&apos;s organisers only.</p>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
