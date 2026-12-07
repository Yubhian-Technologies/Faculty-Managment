"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2, Pencil } from "lucide-react";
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
import { StatusPill, todayIST, whenOf } from "./common";
import { LoadingRows, StateView } from "./StateView";

// One meeting, for every role. What each viewer can do comes from the server's `can` flags (the routes enforce the
// same rules); this screen never decides permissions itself. `loader` lets Management read through its own route.

type Mode = "" | "decline" | "propose" | "cancel" | "reject";

export function MeetingDetail({ id, backHref, loader }: { id: string; backHref: string; loader?: (id: string) => Promise<MeetingDetailData> }) {
  const { toast } = useToast();
  const [d, setD] = useState<MeetingDetailData | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<Mode>("");
  const [remark, setRemark] = useState("");
  const [when, setWhen] = useState({ date: "", startTime: "" });
  const [busy, setBusy] = useState(false);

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

  return (
    <div className="space-y-4">
      <BackLink href={backHref} />
      <PageHeader title={m.title} description={`${m.typeName} · ${m.departmentName} · ${m.hodName}`} actions={<StatusPill status={m.status} />} />
      <div className="space-y-4 xl:columns-2 xl:gap-4 xl:space-y-0 xl:[&>*]:mb-4 xl:[&>*]:break-inside-avoid">

      <Card>
        <CardContent className="grid gap-x-6 gap-y-4 p-5 text-sm sm:grid-cols-2">
          <Fact k="When" v={`${whenOf(m)}${m.date === todayIST() ? " (today)" : ""}`} />
          <Fact k="Where" v={m.mode === "ONLINE" ? <a className="text-primary underline" href={m.link} target="_blank" rel="noreferrer">{m.link}</a> : m.venue} />
          <Fact k="Requested To" v="Principal and Vice Principal" />
          <Fact k="Coordinator" v={m.coordinator?.name ?? "Not assigned yet"} />
          {Object.entries(m.extra).map(([k, v]) => <Fact key={k} k={k.replace(/[_-]/g, " ")} v={v} />)}
          {m.purpose && <div className="sm:col-span-2"><Fact k="Purpose" v={m.purpose} /></div>}
          {m.decision && <div className="sm:col-span-2"><Fact k={m.decision.decision === "ACCEPT" ? "Accepted By" : "Declined By"} v={`${m.decision.byName} · ${formatDateTime(new Date(m.decision.at))}${m.decision.remark ? ` · ${m.decision.remark}` : ""}`} /></div>}
          {m.participants.length > 0 && <div className="sm:col-span-2"><Fact k="Faculty" v={m.participants.map((p) => p.name).join(", ")} /></div>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Agenda</CardTitle></CardHeader>
        <CardContent>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            {m.agenda.map((a) => <li key={a.id}>{a.title}{a.notes && <span className="text-muted-foreground"> - {a.notes}</span>}</li>)}
          </ol>
        </CardContent>
      </Card>

      {m.proposal && m.status === "RESCHEDULE_PROPOSED" && (
        <Card className="border-amber-300"><CardContent className="space-y-3 p-4 text-sm">
          <p><span className="font-medium">{m.proposal.byName}</span> proposed {dmy(m.proposal.date)}, {m.proposal.startTime}{m.proposal.remark ? `: ${m.proposal.remark}` : "."}</p>
          {can.respondToProposal && mode !== "reject" && (
            <div className="flex gap-2">
              <Button disabled={busy} onClick={() => run("Unable to accept the new time.", () => meetingsApi.answerProposal(m.id, { accept: true }), "New time accepted.")}>Accept New Time</Button>
              <Button variant="outline" onClick={() => setMode("reject")}>Reject New Time</Button>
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
            {mode === "decline" && <Reason label="Reason for declining" value={remark} setValue={setRemark} busy={busy} cta="Decline" onCancel={() => setMode("")}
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

      {can.plan && <PlanPanel meeting={m} onDone={load} />}
      {m.coordinatorHistory.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Coordinator History</CardTitle></CardHeader>
          <CardContent><ol className="space-y-2 text-sm">
            {m.coordinatorHistory.map((h, i) => (
              <li key={i}>{h.fromName ? `${h.fromName} replaced by ${h.toName}` : `${h.toName} assigned`} by {h.byName} · {formatDateTime(new Date(h.at))}
                {h.reason && <span className="text-muted-foreground"> · {h.reason}</span>}</li>
            ))}
          </ol></CardContent>
        </Card>
      )}

      {showMinutes && <MinutesPanel key={`${record?.rev ?? 0}-${can.writeRecord}`} meeting={m} record={record} sections={config.sections} editable={can.writeRecord} onChanged={load} />}
      {(actions.length > 0 || can.addAction) && <ActionsPanel meeting={m} record={record} actions={actions} canAdd={can.addAction} onChanged={load} />}

      {(can.close || can.cancel) && (
        <div className="space-y-3">
          {can.close && <Button variant="outline" disabled={busy} onClick={() => confirm("Close this meeting?") && run("Unable to close the meeting.", () => meetingsApi.close(m.id), "Meeting closed.")}>Close Meeting</Button>}
          {can.cancel && mode !== "cancel" && <div><Button variant="ghost" className="text-destructive" onClick={() => setMode("cancel")}>Cancel Meeting</Button></div>}
          {mode === "cancel" && <Reason label="Reason for cancelling" value={remark} setValue={setRemark} busy={busy} cta="Cancel Meeting" onCancel={() => setMode("")}
            onGo={() => run("Unable to cancel the meeting.", () => meetingsApi.cancel(m.id, remark), "Meeting cancelled.")} />}
        </div>
      )}
      </div>
    </div>
  );
}

function BackLink({ href }: { href: string }) {
  return <Link href={href} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Meetings</Link>;
}

function Fact({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{k}</p>
      <div className="mt-0.5 break-words text-sm">{v}</div>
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
    meetingsApi.people(meeting.departmentId).then((r) => setPeople(r.people))
      .catch((e: Error) => toast({ variant: "destructive", title: "Unable to load the faculty.", description: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meeting.departmentId, editing]);

  const changing = !!meeting.coordinator && coordinator !== meeting.coordinator.uid;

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
          <CardTitle className="text-base">Coordinator and Faculty</CardTitle>
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil className="mr-1 h-4 w-4" />Edit</Button>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p><span className="text-muted-foreground">Coordinator: </span>{meeting.coordinator?.name}</p>
          <div>
            <p className="mb-1 text-muted-foreground">Faculty attending:</p>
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
      <CardHeader><CardTitle className="text-base">{meeting.coordinator ? "Edit Coordinator and Faculty" : "Assign Coordinator and Add Faculty"}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {!people ? <Loader2 className="h-4 w-4 animate-spin" /> : (
          <>
            <div><Label>Faculty Coordinator</Label>
              <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={coordinator} onChange={(e) => setCoordinator(e.target.value)}>
                <option value="">Select coordinator</option>
                {people.map((p) => <option key={p.uid} value={p.uid}>{p.name}</option>)}
              </select></div>
            <div><Label>Faculty Attending</Label>
              <div className="grid max-h-56 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
                {people.filter((p) => p.uid !== coordinator).map((p) => (
                  <label key={p.uid} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={chosen.includes(p.uid)} onChange={(e) => setChosen((cur) => (e.target.checked ? [...cur, p.uid] : cur.filter((u) => u !== p.uid)))} />{p.name}
                  </label>
                ))}
              </div></div>
            {changing && <div><Label>Reason for Changing the Coordinator</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
            <div className="flex gap-2">
              <Button onClick={save} disabled={busy || !coordinator}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save Plan</Button>
              {meeting.coordinator && <Button variant="outline" onClick={cancel} disabled={busy}>Cancel</Button>}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
