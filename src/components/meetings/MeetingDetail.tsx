"use client";

import { PersonCheckList } from "@/components/shared/PersonCheckList";
import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, BadgeCheck, CalendarDays, Loader2, MapPin, Pencil, UserRound, Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/useToast";
import { meetingsApi, type MeetingDetailData } from "@/lib/meetings/client";
import { dmy, formatDateTime } from "@/lib/utils";
import type { Meeting, MeetingPerson } from "@/types/meeting";
import { ActionsPanel } from "./ActionsPanel";
import { MinutesPanel } from "./MinutesPanel";
import { RequestForm } from "./RequestForm";
import { PeoplePicker } from "./PeoplePicker";
import { acceptedByOf, meetingPill, StatusPill, todayIST, whenOf } from "./common";
import { LoadingRows, StateView } from "./StateView";

// One meeting, for every role. What each viewer can do comes from the server's `can` flags (the routes enforce the
// same rules); this screen never decides permissions itself. `loader` lets Management read through its own route.

type Mode = "" | "decline" | "propose" | "cancel" | "reject" | "counter";

export function MeetingDetail({ id, backHref, loader }: { id: string; backHref: string; loader?: (id: string) => Promise<MeetingDetailData> }) {
  const { toast } = useToast();
  const [d, setD] = useState<MeetingDetailData | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<Mode>("");
  const [remark, setRemark] = useState("");
  const [when, setWhen] = useState({ date: "", startTime: "" });
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try { setD(await (loader ?? meetingsApi.detail)(id)); setError(""); }
    catch (e) { setError((e as Error).message); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  // load() sets state only after the fetch resolves
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  async function run(title: string, fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    try { await fn(); toast({ title: done }); setMode(""); setRemark(""); await load(); }
    catch (e) { toast({ variant: "destructive", title, description: (e as Error).message }); }
    finally { setBusy(false); }
  }

  if (error) return (
    <div className="space-y-3"><BackLink href={backHref} />
      <StateView picture="error" title="Unable to open the meeting." description={error} action={<Button variant="outline" onClick={() => void load()}>Try Again</Button>} />
    </div>
  );
  if (!d) return <div className="space-y-3"><LoadingRows rows={2} /></div>;
  const { meeting: m, can, record, actions, config } = d;
  const showMinutes = can.writeRecord || record !== null;

  if (editing) return (
    <div className="space-y-4">
      <BackLink href={backHref} />
      <PageHeader title="Edit Meeting" description={`${m.title} · ${m.departmentName}`} />
      <RequestForm initial={m} detailHref={() => backHref} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); void load(); }} />
    </div>
  );

  const accepted = acceptedByOf(m);
  const isToday = m.date === todayIST();
  // Choosing the coordinator and who attends is the main job until it is done: it takes the wide column then.
  const planNow = can.plan && !m.coordinator;
  const work = can.decide || (m.proposal && m.status === "RESCHEDULE_PROPOSED") || showMinutes || actions.length > 0 || can.addAction || can.close || mode === "cancel" || planNow;

  return (
    <div className="space-y-4">
      <BackLink href={backHref} />
      <PageHeader title={m.title} description={m.kind === "LEADERSHIP" ? `${m.typeName} · Called by ${acceptedByOf(m) ?? m.hodName}` : `${m.typeName} · ${m.departmentName} · ${m.hodName}`} actions={(
        <div className="flex flex-wrap items-center gap-2">
          {can.edit && <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil className="mr-1 h-4 w-4" />Edit Meeting</Button>}
          {can.cancel && mode !== "cancel" && <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setMode("cancel")}>Cancel Meeting</Button>}
          <StatusPill {...meetingPill(m)} />
        </div>
      )} />

      {/* Summary: the four facts everyone looks for, then purpose and who attends. */}
      <Card>
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Fact icon={<CalendarDays className="h-4 w-4" />} k="When" v={<>{whenOf(m)}{isToday && <Badge className="ml-2 align-middle">Today</Badge>}</>} />
            <Fact icon={m.mode === "ONLINE" ? <Video className="h-4 w-4" /> : <MapPin className="h-4 w-4" />} k={m.mode === "ONLINE" ? "Online" : "Venue"}
              v={m.mode === "ONLINE" ? <a className="break-all text-primary underline" href={m.link} target="_blank" rel="noreferrer">{m.link}</a> : m.venue || "-"} />
            <Fact icon={<BadgeCheck className="h-4 w-4" />} k={m.kind === "LEADERSHIP" ? "Called By" : accepted ? "Accepted By" : "Requested To"}
              v={<>{accepted ?? "Principal and Vice Principal"}{m.decision?.decision === "ACCEPT" && <span className="block text-xs text-muted-foreground">{formatDateTime(new Date(m.decision.at))}</span>}</>} />
            <Fact icon={<UserRound className="h-4 w-4" />} k="Coordinator" v={m.coordinator?.name ?? <span className="text-muted-foreground">Not assigned yet</span>} />
          </div>
          {(m.purpose || Object.keys(m.extra).length > 0 || m.decision?.remark || m.decision?.decision === "DECLINE") && (
            <div className="grid gap-3 border-t pt-4 sm:grid-cols-2">
              {m.purpose && <div className="sm:col-span-2"><Fact k="Purpose" v={m.purpose} /></div>}
              {Object.entries(m.extra).map(([k, v]) => <Fact key={k} k={k.replace(/[_-]/g, " ")} v={v} />)}
              {m.decision?.decision === "DECLINE" && <Fact k="Declined By" v={`${m.decision.byName} · ${formatDateTime(new Date(m.decision.at))}`} />}
              {m.decision?.remark && <Fact k="Decision Note" v={m.decision.remark} />}
            </div>
          )}
          {m.participants.length > 0 && (
            <div className="border-t pt-4">
              <p className="mb-2 text-xs text-muted-foreground">Faculty Attending ({m.participants.length})</p>
              <div className="flex flex-wrap gap-1.5">
                {m.participants.map((p) => (
                  <span key={p.uid} className={`rounded-full border px-2.5 py-0.5 text-xs ${p.hod ? "border-primary/20 bg-primary/10 text-primary" : "bg-muted"}`}>
                    {p.name}{p.hod ? " · HOD" : ""}{m.kind === "LEADERSHIP" && p.department ? ` · ${p.department}` : ""}
                  </span>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className={`grid items-start gap-4 ${work ? "lg:grid-cols-3" : ""}`}>
        {work && (
          <div className="min-w-0 space-y-4 lg:col-span-2">
            {mode === "cancel" && (
              <Card className="border-red-200"><CardContent className="space-y-2 p-4">
                <p className="text-sm font-semibold">Cancel This Meeting</p>
                <p className="text-xs text-muted-foreground">Everyone on the meeting is told, with your reason.</p>
                <Reason label="Reason for Cancelling" value={remark} setValue={setRemark} busy={busy} cta="Cancel Meeting" onCancel={() => setMode("")}
                  onGo={() => run("Unable to cancel the meeting.", () => meetingsApi.cancel(m.id, remark), "Meeting cancelled.")} />
              </CardContent></Card>
            )}
            {planNow && <PlanPanel meeting={m} onDone={load} />}
            {m.proposal && m.status === "RESCHEDULE_PROPOSED" && (
              <Card className="border-amber-200 bg-amber-50/50"><CardContent className="space-y-3 p-4 text-sm">
                <p><span className="font-medium">{m.proposal.byName}</span> proposed {dmy(m.proposal.date)}, {m.proposal.startTime}{m.proposal.remark ? `: ${m.proposal.remark}` : "."}</p>
                {can.respondToProposal && mode !== "reject" && mode !== "counter" && (
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={busy} onClick={() => run("Unable to accept the new time.", () => meetingsApi.answerProposal(m.id, { accept: true }), "New time accepted.")}>Accept New Time</Button>
                    <Button variant="outline" onClick={() => setMode("counter")}>Suggest Another Time</Button>
                    <Button variant="outline" onClick={() => setMode("reject")}>Reject New Time</Button>
                  </div>
                )}
                {mode === "counter" && (
                  <div className="space-y-2">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div><Label>Date</Label><Input type="date" min={todayIST()} value={when.date} onChange={(e) => setWhen({ ...when, date: e.target.value })} /></div>
                      <div><Label>Start Time</Label><Input type="time" value={when.startTime} onChange={(e) => setWhen({ ...when, startTime: e.target.value })} /></div>
                    </div>
                    <Reason label="Note for the Principal / Vice Principal" value={remark} setValue={setRemark} busy={busy} cta="Send Suggestion" onCancel={() => setMode("")}
                      onGo={() => run("Unable to suggest another time.", () => meetingsApi.answerProposal(m.id, { counter: when, reason: remark }), "Another time suggested.")} />
                  </div>
                )}
                {mode === "reject" && (
                  <Reason label="Reason" value={remark} setValue={setRemark} busy={busy} cta="Reject New Time" onCancel={() => setMode("")}
                    onGo={() => run("Unable to reject the new time.", () => meetingsApi.answerProposal(m.id, { accept: false, reason: remark }), "New time rejected.")} />
                )}
              </CardContent></Card>
            )}

            {can.decide && (
              <Card className="border-primary/40">
                <CardHeader><CardTitle className="text-base">Your Decision</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  {mode === "" && (
                    <div className="flex flex-wrap gap-2">
                      <Button disabled={busy} onClick={() => run("Unable to accept the meeting.", () => meetingsApi.decide(m.id, { decision: "ACCEPT" }), "Meeting accepted.")}>Accept</Button>
                      <Button variant="outline" onClick={() => setMode("propose")}>Propose Another Time</Button>
                      <Button variant="outline" onClick={() => setMode("decline")}>Decline</Button>
                    </div>
                  )}
                  {mode === "decline" && <Reason label="Reason for Declining" value={remark} setValue={setRemark} busy={busy} cta="Decline" onCancel={() => setMode("")}
                    onGo={() => run("Unable to decline the meeting.", () => meetingsApi.decide(m.id, { decision: "DECLINE", remark }), "Meeting declined.")} />}
                  {mode === "propose" && (
                    <div className="space-y-2">
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div><Label>Date</Label><Input type="date" min={todayIST()} value={when.date} onChange={(e) => setWhen({ ...when, date: e.target.value })} /></div>
                        <div><Label>Start Time</Label><Input type="time" value={when.startTime} onChange={(e) => setWhen({ ...when, startTime: e.target.value })} /></div>
                      </div>
                      <Reason label="Note for the HOD" value={remark} setValue={setRemark} busy={busy} cta="Send Proposal" onCancel={() => setMode("")}
                        onGo={() => run("Unable to propose the new time.", () => meetingsApi.decide(m.id, { decision: "PROPOSE", remark, ...when }), "New time proposed.")} />
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {showMinutes && <MinutesPanel key={`${record?.rev ?? 0}-${can.writeRecord}`} meeting={m} record={record} sections={config.sections} editable={can.writeRecord} canCorrect={can.correctRecord} onChanged={load} />}
            {(actions.length > 0 || can.addAction) && <ActionsPanel meeting={m} record={record} actions={actions} canAdd={can.addAction} onChanged={load} />}

            {can.close && (
              <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="text-sm font-semibold">All Action Items Are Done</p>
                  <p className="text-xs text-muted-foreground">Close the meeting to finish it. It stays in History.</p>
                </div>
                <Button disabled={busy} onClick={() => confirm("Close this meeting?") && run("Unable to close the meeting.", () => meetingsApi.close(m.id), "Meeting closed.")}>Close Meeting</Button>
              </CardContent></Card>
            )}
          </div>
        )}

        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Agenda</CardTitle></CardHeader>
            <CardContent>
              <ol className="space-y-2 text-sm">
                {m.agenda.map((a, i) => (
                  <li key={a.id} className="flex gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">{i + 1}</span>
                    <span className="min-w-0">{a.title}{a.notes && <span className="block text-xs text-muted-foreground">{a.notes}</span>}</span>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>

          {can.plan && !planNow && <PlanPanel meeting={m} onDone={load} />}

          {m.coordinatorHistory.length > 0 && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Coordinator History</CardTitle></CardHeader>
              <CardContent><ol className="space-y-3 border-l pl-3 text-sm">
                {m.coordinatorHistory.map((h, i) => (
                  <li key={i}>
                    <p>{h.fromName ? `${h.fromName} replaced by ${h.toName}` : `${h.toName} assigned`}</p>
                    <p className="text-xs text-muted-foreground">{h.byName} · {formatDateTime(new Date(h.at))}{h.reason && h.reason !== "Assigned" ? ` · ${h.reason}` : ""}</p>
                  </li>
                ))}
              </ol></CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function BackLink({ href }: { href: string }) {
  return <Link href={href} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Meetings</Link>;
}

function Fact({ k, v, icon }: { k: string; v: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2.5">
      {icon && <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">{icon}</span>}
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{k}</p>
        <div className="mt-0.5 break-words text-sm font-medium">{v}</div>
      </div>
    </div>
  );
}

function Reason({ label, value, setValue, busy, cta, onGo, onCancel }: {
  label: string; value: string; setValue: (v: string) => void; busy: boolean; cta: string; onGo: () => void; onCancel: () => void;
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Textarea rows={2} value={value} onChange={(e) => setValue(e.target.value)} />
      <div className="flex gap-2">
        <Button disabled={busy} onClick={onGo}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{cta}</Button>
        <Button variant="outline" onClick={onCancel}>Back</Button>
      </div>
    </div>
  );
}

// The HOD sets (or replaces) the coordinator and picks the faculty. Replacing needs a reason; the server keeps the history.
function PlanPanel({ meeting, onDone }: { meeting: Meeting; onDone: () => void }) {
  const { toast } = useToast();
  const [people, setPeople] = useState<MeetingPerson[] | null>(null);
  const [coordinator, setCoordinator] = useState(meeting.coordinator?.uid ?? "");
  const [chosen, setChosen] = useState<string[]>(meeting.participants.map((p) => p.uid));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  // Shown as text once a coordinator is set; Edit opens the pickers. No coordinator yet: the pickers are open.
  const [editing, setEditing] = useState(!meeting.coordinator);

  useEffect(() => {
    if (!editing) return;
    (meeting.kind === "LEADERSHIP" ? meetingsApi.collegePeople() : meetingsApi.people(meeting.departmentId)).then((r) => setPeople(r.people))
      .catch((e: Error) => toast({ variant: "destructive", title: "Unable to load the faculty.", description: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meeting.departmentId, editing]);

  const changing = !!meeting.coordinator && coordinator !== meeting.coordinator.uid;
  // A meeting the Principal / VP called: anyone of the college, shown with their department and HOD tag.
  const wide = meeting.kind === "LEADERSHIP";

  async function save() {
    setBusy(true);
    try {
      await meetingsApi.plan(meeting.id, { coordinatorUid: coordinator, participantUids: chosen.filter((u) => u !== coordinator), reason });
      toast({ title: "Meeting plan saved." });
      setReason(""); setEditing(false);
      onDone();
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to save the plan.", description: (e as Error).message });
    } finally { setBusy(false); }
  }

  function cancel() {
    setCoordinator(meeting.coordinator?.uid ?? ""); setChosen(meeting.participants.map((p) => p.uid)); setReason(""); setEditing(false);
  }

  if (!editing) {
    return (
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">{wide ? "Coordinator and Attendees" : "Coordinator and Faculty"}</CardTitle>
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil className="mr-1 h-4 w-4" />Edit</Button>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p><span className="text-muted-foreground">Coordinator: </span>{meeting.coordinator?.name}</p>
          <div>
            <p className="mb-1 text-muted-foreground">{wide ? "Attending:" : "Faculty attending:"}</p>
            {meeting.participants.length === 0 ? <p>No faculty added.</p> : (
              <div className="flex flex-wrap gap-1.5">{meeting.participants.map((p) => <span key={p.uid} className="rounded-full bg-muted px-2.5 py-0.5 text-xs">{p.name}</span>)}</div>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-primary/40">
      <CardHeader><CardTitle className="text-base">{meeting.coordinator ? (wide ? "Edit Coordinator and Attendees" : "Edit Coordinator and Faculty") : (wide ? "Choose the Coordinator and Who Attends" : "Assign Coordinator and Add Faculty")}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {!people ? <Loader2 className="h-4 w-4 animate-spin" /> : (
          <>
            <section className="space-y-2">
              <PlanStep n={1} title={wide ? "Coordinator" : "Faculty Coordinator"} sub="Writes the minutes and assigns the action items." />
              <div className="max-w-md">
                <PersonSearchSelect value={coordinator} placeholder="Select coordinator"
                  options={people.map((p) => ({ value: p.uid, label: p.name, ...(wide ? { hint: [p.hod ? "HOD" : "", p.department].filter(Boolean).join(" · ") } : {}) }))}
                  onValueChange={setCoordinator} />
              </div>
              {changing && <div className="max-w-md space-y-1"><Label>Reason for Changing the Coordinator *</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
            </section>
            <section className="space-y-2 border-t pt-4">
              <PlanStep n={2} title={wide ? "Who Attends" : "Faculty Attending"} sub={wide ? "HODs and faculty of any department." : "Faculty of your department."} />
              {wide ? (
                <PeoplePicker people={people} selected={chosen} onChange={setChosen} exclude={coordinator} />
              ) : (
                <div className="rounded-md border p-2">
                  <PersonCheckList options={people.filter((p) => p.uid !== coordinator).map((p) => ({ value: p.uid, label: p.name }))} selected={chosen} onChange={setChosen} />
                </div>
              )}
            </section>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
              <p className="text-xs text-muted-foreground">
                {coordinator ? `${chosen.filter((u) => u !== coordinator).length} attending, plus the coordinator.` : "Choose the coordinator to save the plan."}
              </p>
              <div className="flex gap-2">
                {meeting.coordinator && <Button variant="outline" onClick={cancel} disabled={busy}>Cancel</Button>}
                <Button onClick={save} disabled={busy || !coordinator}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save Plan</Button>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function PlanStep({ n, title, sub }: { n: number; title: string; sub: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{n}</span>
      <div>
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-xs text-muted-foreground">{sub}</p>
      </div>
    </div>
  );
}
