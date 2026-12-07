"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { TicketCard, type StudentTicket } from "@/components/theatre/TicketCard";
import { StudentFoodOrder } from "@/components/theatre/StudentFoodOrder";
import { toast } from "@/hooks/useToast";
import { api, fmtWhen } from "@/lib/theatre/client";

interface ShowCard { id: string; movieName: string; posterUrl: string; startsAtMs: number; endsAtMs: number; maxSeatsPerStudent: number; seatsLeft: number; started: boolean }
const CACHE_KEY = "theatre_tickets_v1";

export default function StudentShowsPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"shows" | "tickets">("shows");
  const [foodFor, setFoodFor] = useState<string | null>(null);
  const [cached, setCached] = useState<StudentTicket[]>([]);
  const shows = useQuery({ queryKey: ["student-shows"], queryFn: () => api<{ shows: ShowCard[]; notice: string | null }>("/api/college/student/me/shows") });
  const tickets = useQuery({ queryKey: ["student-theatre-tickets"], queryFn: () => api<{ tickets: StudentTicket[] }>("/api/college/student/me/theatre-tickets") });

  // Tickets stay on the phone: the last answer is kept so a QR still opens with no signal at the door.
  useEffect(() => { try { setCached(JSON.parse(localStorage.getItem(CACHE_KEY) ?? "[]")); } catch { /* none kept */ } }, []);
  useEffect(() => { if (tickets.data) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(tickets.data.tickets)); } catch { /* storage full */ } } }, [tickets.data]);
  const list = tickets.data?.tickets ?? (tickets.isError ? cached : []);

  async function cancel(t: StudentTicket) {
    if (!window.confirm(`Cancel seat ${t.seatId} for ${t.movieName}?`)) return;
    try { await api(`/api/college/student/me/theatre-tickets/${t.id}`, "DELETE"); toast({ title: "Ticket cancelled." }); qc.invalidateQueries({ queryKey: ["student-theatre-tickets"] }); qc.invalidateQueries({ queryKey: ["student-shows"] }); }
    catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Movie Shows" description="Book a seat for the hostel movie shows. Your ticket is a QR code for that show only." />
      <div className="flex gap-2">
        <Button variant={tab === "shows" ? "default" : "outline"} onClick={() => setTab("shows")}>Book a Show</Button>
        <Button variant={tab === "tickets" ? "default" : "outline"} onClick={() => setTab("tickets")}>My Tickets{list.filter((t) => t.status === "ACTIVE").length ? ` (${list.filter((t) => t.status === "ACTIVE").length})` : ""}</Button>
      </div>

      {tab === "shows" && (
        <>
          {shows.isError && <p className="text-sm text-destructive">{(shows.error as Error).message}</p>}
          {shows.data?.notice && <p className="rounded-md bg-muted p-4 text-sm">{shows.data.notice}</p>}
          {shows.isLoading && <p className="text-sm text-muted-foreground">Loading shows...</p>}
          {shows.data && !shows.data.notice && shows.data.shows.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No shows are open for booking right now.</p>}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {(shows.data?.shows ?? []).map((s) => (
              <Card key={s.id}><CardContent className="flex gap-3 p-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {s.posterUrl ? <img src={s.posterUrl} alt="" className="h-32 w-24 rounded object-cover" /> : <div className="h-32 w-24 rounded bg-muted" />}
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold">{s.movieName}</p>
                  <p className="text-xs text-muted-foreground">{fmtWhen(s.startsAtMs)}</p>
                  <Badge variant="secondary">{s.seatsLeft} seats left</Badge>
                  <p className="text-xs text-muted-foreground">Up to {s.maxSeatsPerStudent} seat{s.maxSeatsPerStudent === 1 ? "" : "s"} each</p>
                  <div className="pt-1">{s.started ? <Badge variant="outline">Started</Badge> : s.seatsLeft === 0 ? <Badge variant="outline">Full</Badge> : <Button size="sm" asChild><Link href={`/student/shows/${s.id}`}>Select Seats</Link></Button>}</div>
                </div>
              </CardContent></Card>
            ))}
          </div>
        </>
      )}

      {tab === "tickets" && (
        <div className="space-y-4">
          {tickets.isError && <p className="text-sm text-muted-foreground">You are offline or the server is unreachable. Showing the tickets saved on this device.</p>}
          {list.length === 0 && !tickets.isLoading && <p className="py-10 text-center text-sm text-muted-foreground">You have no tickets yet.</p>}
          {list.map((t) => (
            <div key={t.id} className="space-y-3">
              <TicketCard t={t} onCancel={() => cancel(t)} onFood={() => setFoodFor(foodFor === t.id ? null : t.id)} />
              {foodFor === t.id && <StudentFoodOrder ticketId={t.id} seatId={t.seatId} onClose={() => setFoodFor(null)} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
