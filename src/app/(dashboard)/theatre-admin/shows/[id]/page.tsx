"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BackButton } from "@/components/theatre/BackButton";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { SeatMap } from "@/components/theatre/SeatMap";
import { ShowForm } from "@/components/theatre/ShowForm";
import { toast } from "@/hooks/useToast";
import { api, audienceLabel, delayLabel, fmtWhen } from "@/lib/theatre/client";
import { effectiveShowStatus, entryOpensAt, releaseProblems, totalSeats } from "@/lib/theatre/rules";
import { DelayDialog } from "@/components/theatre/DelayDialog";
import { useDialogs } from "@/components/theatre/useDialogs";
import type { ShowStatus, TheatreShow, TheatreTicket } from "@/types/theatre";

export default function ShowDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const qc = useQueryClient();
  const { confirm, dialogs } = useDialogs();
  const [editing, setEditing] = useState(false);
  const [delaying, setDelaying] = useState(false);
  // A real clock: booking closes and the show ends by the time, even on a page that stays open.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNowMs(Date.now()), 15_000); return () => clearInterval(t); }, []);
  const q = useQuery({ queryKey: ["theatre-show", id], queryFn: () => api<{ show: TheatreShow; tickets: TheatreTicket[] }>(`/api/college/theatre/shows/${id}`) });
  const show = q.data?.show;
  const live = (q.data?.tickets ?? []).filter((t) => t.status !== "CANCELLED");
  const refresh = () => { qc.invalidateQueries({ queryKey: ["theatre-show", id] }); qc.invalidateQueries({ queryKey: ["theatre-shows"] }); };

  async function setStatus(status: ShowStatus) {
    if (status === "CANCELLED" && !(await confirm({ title: "Cancel this show?", description: "Every ticket is cancelled and the students are told.", confirmLabel: "Cancel Show", destructive: true }))) return;
    try { await api(`/api/college/theatre/shows/${id}`, "PATCH", { action: "STATUS", status }); toast({ title: `Show ${status.toLowerCase()}.` }); refresh(); }
    catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
  }
  async function release() {
    if (!show) return;
    const held = show.blockedSeats?.length ?? 0;
    const open = totalSeats({ ...show, blockedSeats: [] }) - held;
    if (!(await confirm({ title: "Release this show for booking?", description: `${open} seat${open === 1 ? "" : "s"} will open to students${held ? ` and ${held} stay held back` : ""}.`, confirmLabel: "Release" }))) return;
    await setStatus("OPEN");
  }
  async function allowEntry() {
    if (!(await confirm({ title: "Allow entry now?", description: "Tickets for this show can be scanned straight away, whatever entry time was set.", confirmLabel: "Allow Entry" }))) return;
    try { await api(`/api/college/theatre/shows/${id}`, "PATCH", { action: "ALLOW_ENTRY" }); toast({ title: "Entry is open." }); refresh(); }
    catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
  }
  async function delay(minutes: number, reason: string) {
    setDelaying(false);
    try {
      const r = await api<{ notified: number }>(`/api/college/theatre/shows/${id}`, "PATCH", { action: "DELAY", minutes, reason });
      toast({ title: `Show delayed by ${delayLabel(minutes)}. ${r.notified} student${r.notified === 1 ? "" : "s"} told.` }); refresh();
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
  }
  async function cancelTicket(t: TheatreTicket) {
    if (!(await confirm({ title: `Cancel seat ${t.seatId}?`, description: `The ticket of ${t.studentName} (${t.rollNumber}) is cancelled and the seat is freed.`, confirmLabel: "Cancel Ticket", destructive: true }))) return;
    try { await api(`/api/college/theatre/tickets/${t.id}`, "DELETE"); toast({ title: "Ticket cancelled." }); refresh(); }
    catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
  }

  if (q.isError) return <p className="text-sm text-destructive">{(q.error as Error).message}</p>;
  if (!show) return <p className="text-sm text-muted-foreground">Loading show...</p>;
  const missing = releaseProblems(show);
  const eff = effectiveShowStatus(show, nowMs);
  const over = eff === "CANCELLED" || eff === "ENDED";
  const entryOpen = nowMs >= entryOpensAt(show);
  const names = Object.fromEntries(live.map((t) => [t.seatId, `${t.studentName} (${t.rollNumber})`]));

  return (
    <div className="space-y-6">
      {dialogs}
      <DelayDialog open={delaying} onClose={() => setDelaying(false)} onConfirm={delay} />
      <div className="-mb-3"><BackButton fallbackHref="/theatre-admin/shows" /></div>
      <PageHeader
        title={show.movieName}
        description={`${fmtWhen(show.startsAtMs)} to ${fmtWhen(show.endsAtMs)}`}
        actions={<div className="flex flex-wrap gap-2">
          {!over && show.status === "DRAFT" && <Button onClick={release} disabled={missing.length > 0}>Release for Booking</Button>}
          {!over && <Button variant="outline" onClick={() => setDelaying(true)}>Delay Show</Button>}
          {!over && !entryOpen && <Button variant="outline" onClick={allowEntry}>Allow Entry</Button>}
          {!over && show.status !== "DRAFT" && eff === "OPEN" && <Button variant="outline" onClick={() => setStatus("CLOSED")}>Close Booking</Button>}
          {!over && show.status !== "DRAFT" && eff !== "OPEN" && (
            <>
              <Button variant="outline" disabled title="Booking is already closed">Close Booking</Button>
              {show.status === "CLOSED" && nowMs < show.startsAtMs && <Button onClick={() => setStatus("OPEN")}>Reopen Booking</Button>}
            </>
          )}
          {!over && <Button variant="outline" asChild><Link href={`/theatre-admin/scan?showId=${id}`}>Scan Tickets</Link></Button>}
          {!over && <Button variant="destructive" onClick={() => setStatus("CANCELLED")}>Cancel Show</Button>}
        </div>}
      />
      {show.status === "DRAFT" && missing.length > 0 && (
        <p role="alert" className="text-sm text-destructive">Fill in before releasing: {missing.join(", ")}. Use Edit Show.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Badge variant="outline">{audienceLabel(show.audience)}</Badge><Badge>{eff}</Badge>
        {!!show.delayedByMin && !over && <Badge variant="outline" className="border-amber-500 text-amber-700">Delayed {delayLabel(show.delayedByMin)}{show.originalStartsAtMs ? ` (was ${fmtWhen(show.originalStartsAtMs)})` : ""}</Badge>}
        {show.autoClosed && <Badge variant="secondary">Closed automatically - every seat is booked</Badge>}
        <Badge variant="secondary">Entry {entryOpen ? "open" : `opens ${fmtWhen(entryOpensAt(show))}`}</Badge>
        {show.cancelUntilMs ? <Badge variant="secondary">Cancel until {fmtWhen(show.cancelUntilMs)}</Badge> : null}
        <Badge variant="secondary">{live.length} seats booked</Badge>
        <Badge variant="secondary">{live.filter((t) => t.status === "USED").length} entered</Badge>
      </div>

      <Card><CardContent className="p-6">
        <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Seats</h2>
          {!over && <Button variant="outline" size="sm" onClick={() => setEditing((v) => !v)}>{editing ? "Close Editor" : "Edit Show"}</Button>}
        </div>
        {editing ? (
          <ShowForm show={show} onSaved={() => { setEditing(false); refresh(); }} />
        ) : (
          <>
            <SeatMap rows={show.rows} seatsPerRow={show.seatsPerRow} rowSeats={show.rowSeats} blocked={show.blockedSeats ?? []} taken={live.map((t) => t.seatId)} names={names} />
            {show.status === "DRAFT" && <p className="mt-4 text-center text-xs text-muted-foreground">To hold seats back, list them under Blocked Seats in Edit Show. Click Release for Booking when you are ready.</p>}
          </>
        )}
      </CardContent></Card>

      <Card><CardContent className="p-6">
        <h2 className="mb-3 font-semibold">Students</h2>
        {live.length === 0 ? <p className="text-sm text-muted-foreground">No bookings yet.</p> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-2">Seat</th><th>Name</th><th>Regd. No</th><th>Entry</th><th /></tr></thead>
            <tbody className="divide-y">
              {live.sort((a, b) => a.seatId.localeCompare(b.seatId, undefined, { numeric: true })).map((t) => (
                <tr key={t.id}><td className="py-2 font-medium">{t.seatId}</td><td>{t.studentName}</td><td>{t.rollNumber}</td>
                  <td>{t.status === "USED" ? <Badge>Entered</Badge> : <Badge variant="secondary">Not yet</Badge>}</td>
                  <td className="text-right">{t.status === "ACTIVE" && <Button size="sm" variant="ghost" onClick={() => cancelTicket(t)}>Cancel</Button>}</td></tr>
              ))}
            </tbody>
          </table></div>
        )}
      </CardContent></Card>
    </div>
  );
}
