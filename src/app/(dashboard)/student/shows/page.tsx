"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { TicketCard, type StudentTicket } from "@/components/theatre/TicketCard";
import { StudentFoodOrder } from "@/components/theatre/StudentFoodOrder";
import { toast } from "@/hooks/useToast";
import { api, delayLabel, fmtWhen } from "@/lib/theatre/client";
import { useDialogs } from "@/components/theatre/useDialogs";
import { ShowPoster } from "@/components/theatre/ShowPoster";
import { ShowCarousel, ShowSlot } from "@/components/theatre/ShowCarousel";

interface ShowCard { id: string; movieName: string; posterUrl: string; startsAtMs: number; endsAtMs: number; maxSeatsPerStudent: number; seatsLeft: number; started: boolean; full: boolean; delayedByMin?: number }
const CACHE_KEY = "theatre_tickets_v1";

export default function StudentShowsPage() {
  const qc = useQueryClient();
  const { confirm, dialogs } = useDialogs();
  const [tab, setTab] = useState<"shows" | "tickets">("shows");
  const [foodFor, setFoodFor] = useState<string | null>(null);
  const [cached, setCached] = useState<StudentTicket[]>([]);
  // "?tab=tickets" (from the seats-locked popup) opens My Tickets straight away.
  // During a client-side navigation the address bar can still show the old URL when this runs, so the popup also leaves a note in sessionStorage.
  useEffect(() => {
    const note = sessionStorage.getItem("theatre-open-tab");
    sessionStorage.removeItem("theatre-open-tab");
    if (note === "tickets" || new URLSearchParams(window.location.search).get("tab") === "tickets") setTab("tickets");
  }, []);
  const shows = useQuery({ queryKey: ["student-shows"], queryFn: () => api<{ shows: ShowCard[]; notice: string | null }>("/api/college/student/me/shows") });
  const tickets = useQuery({ queryKey: ["student-theatre-tickets"], queryFn: () => api<{ tickets: StudentTicket[] }>("/api/college/student/me/theatre-tickets"),
    // Food opening, cancel deadlines and show start all depend on the clock, so never serve a cached answer here.
    staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: true, refetchInterval: 60_000 });

  // Tickets stay on the phone: the last answer is kept so a QR still opens with no signal at the door.
  useEffect(() => { try { setCached(JSON.parse(localStorage.getItem(CACHE_KEY) ?? "[]")); } catch { /* none kept */ } }, []);
  useEffect(() => { if (tickets.data) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(tickets.data.tickets)); } catch { /* storage full */ } } }, [tickets.data]);
  const list = tickets.data?.tickets ?? (tickets.isError ? cached : []);
  // A ticket is "current" until its show ends or the ticket / show is cancelled; everything else is kept apart under Past Tickets.
  const [loadedAt] = useState(() => Date.now());
  const [showPast, setShowPast] = useState(false);
  const isOver = (t: StudentTicket) => t.endsAtMs <= (tickets.dataUpdatedAt || loadedAt);
  const current = list.filter((t) => t.status !== "CANCELLED" && !t.showCancelled && !isOver(t)).sort((a, b) => b.startsAtMs - a.startsAtMs || a.seatId.localeCompare(b.seatId, undefined, { numeric: true }));
  const past = list.filter((t) => !current.includes(t)).sort((a, b) => b.startsAtMs - a.startsAtMs);

  // Tickets being cancelled right now: a second tap (or a second confirm) of the same ticket does nothing.
  const cancelling = useRef<Set<string>>(new Set());
  async function cancel(t: StudentTicket) {
    if (cancelling.current.has(t.id)) return;
    cancelling.current.add(t.id);
    try { await cancelOnce(t); } finally { cancelling.current.delete(t.id); }
  }
  async function cancelOnce(t: StudentTicket) {
    if (!(await confirm({ title: `Cancel seat ${t.seatId}?`, description: `Your ticket for ${t.movieName} is cancelled and the seat is released for others.`, confirmLabel: "Cancel Ticket", destructive: true }))) return;
    try { await api(`/api/college/student/me/theatre-tickets/${t.id}`, "DELETE"); toast({ title: "Ticket cancelled." }); qc.invalidateQueries({ queryKey: ["student-theatre-tickets"] }); qc.invalidateQueries({ queryKey: ["student-shows"] }); }
    catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
  }

  return (
    <div className="space-y-6">
      {dialogs}
      <PageHeader
        title="Movie Shows"
        description="Book a seat for the hostel movie shows. Your ticket is a QR code for that show only."
        actions={<>
          <Button variant={tab === "shows" ? "default" : "outline"} onClick={() => setTab("shows")}>Book a Show</Button>
          <Button variant={tab === "tickets" ? "default" : "outline"} onClick={() => setTab("tickets")}>My Tickets{current.length ? ` (${current.length})` : ""}</Button>
        </>}
      />

      {tab === "shows" && (
        <>
          {shows.isError && <p className="text-sm text-destructive">{(shows.error as Error).message}</p>}
          {shows.data?.notice && <p className="rounded-md bg-muted p-4 text-sm">{shows.data.notice}</p>}
          {shows.isLoading && <p className="text-sm text-muted-foreground">Loading shows...</p>}
          {shows.data && !shows.data.notice && shows.data.shows.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No shows are open for booking right now.</p>}
          <ShowCarousel>
            {(shows.data?.shows ?? []).map((s) => (
              <ShowSlot key={s.id}><Card className="flex h-full flex-col overflow-hidden">
                <ShowPoster url={s.posterUrl} name={s.movieName} badge={s.started ? <Badge className="bg-black/70 text-white hover:bg-black/70">Started</Badge> : undefined} />
                <CardContent className="flex flex-1 flex-col gap-1.5 p-2.5 sm:gap-2 sm:p-4">
                  <p className="truncate text-sm font-semibold sm:text-base">{s.movieName}</p>
                  <p className="text-[11px] text-muted-foreground sm:text-xs">{fmtWhen(s.startsAtMs)}</p>
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 [&_.text-xs]:text-[10px] sm:[&_.text-xs]:text-xs">
                    {!!s.delayedByMin && <Badge variant="outline" className="border-amber-500 text-amber-700">Delayed {delayLabel(s.delayedByMin)}</Badge>}
                    <Badge variant="secondary">{s.full ? "Sold out" : `${s.seatsLeft} seats left`}</Badge>
                    <span className="text-xs text-muted-foreground">Up to {s.maxSeatsPerStudent} seat{s.maxSeatsPerStudent === 1 ? "" : "s"} each</span>
                  </div>
                  <div className="mt-auto pt-2">
                    {s.started ? null : s.full ? <Badge variant="outline">Full - booking closed</Badge> : <Button size="sm" className="w-full" asChild><Link href={`/student/shows/${s.id}`}>Select Seats</Link></Button>}
                  </div>
                </CardContent>
              </Card></ShowSlot>
            ))}
          </ShowCarousel>
        </>
      )}

      {tab === "tickets" && (
        <div className="space-y-4">
          {tickets.isError && <p className="text-sm text-muted-foreground">You are offline or the server is unreachable. Showing the tickets saved on this device.</p>}
          {current.length === 0 && !tickets.isLoading && <p className="py-10 text-center text-sm text-muted-foreground">You have no tickets for upcoming shows.</p>}
          {/* Two tickets side by side on wide screens; the food order of a ticket opens across the full row. */}
          <div className="grid gap-4 md:grid-cols-2">
            {current.map((t) => (
              <div key={t.id} className="space-y-3">
                <TicketCard t={t} onCancel={() => cancel(t)} onFood={() => setFoodFor(foodFor === t.id ? null : t.id)} />
                {foodFor === t.id && <StudentFoodOrder ticketId={t.id} seatId={t.seatId} onClose={() => setFoodFor(null)} />}
              </div>
            ))}
          </div>
          {past.length > 0 && (
            <div className="space-y-3 pt-2">
              <Button variant="ghost" size="sm" onClick={() => setShowPast((v) => !v)}>{showPast ? "Hide" : "Show"} Past Tickets ({past.length})</Button>
              {showPast && <div className="grid gap-4 md:grid-cols-2">{past.map((t) => <TicketCard key={t.id} t={t} over={isOver(t)} />)}</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
