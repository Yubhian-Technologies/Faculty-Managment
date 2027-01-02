"use client";

import { Ticket } from "lucide-react";
import { Confetti } from "@/components/theatre/Confetti";
import { use, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SeatMap } from "@/components/theatre/SeatMap";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { api, apiRetry, fmtWhen, isRetryable, newIdempotencyKey } from "@/lib/theatre/client";

interface Map { show: { id: string; movieName: string; posterUrl: string; startsAtMs: number; endsAtMs: number; rows: number; seatsPerRow: number; rowSeats: number[] | null; blockedSeats: string[]; maxSeatsPerStudent: number; status: string }; taken: string[]; mine: string[]; heldByOthers: string[]; myHolds: string[] }
interface HoldAnswer { held: string[]; rejected: { seat: string; reason: "TAKEN" | "HELD" | "LIMIT" }[] }

export default function SelectSeatsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const qc = useQueryClient();
  // The map is refreshed every few seconds so seats other students are picking show up orange almost at once.
  const q = useQuery({ queryKey: ["student-show", id], queryFn: () => api<Map>(`/api/college/student/me/shows/${id}`), refetchInterval: 4_000 });
  // null = nothing touched yet: the picks this student already held (a reload) are used.
  const [pickedState, setPicked] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [lockedSeats, setLockedSeats] = useState<string[] | null>(null);
  // One id per "Lock Seats" intent. A retry (slow network, double tap) reuses it and gets the same tickets, never a second booking.
  const keyRef = useRef<string | null>(null);
  const pickedRef = useRef<string[]>([]);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bookedRef = useRef(false);
  const d = q.data;
  const room = d ? d.show.maxSeatsPerStudent - d.mine.length : 0;
  // A pick that was taken, or picked by someone else first, drops out by itself.
  const gone = new Set([...(d?.taken ?? []), ...(d?.heldByOthers ?? [])]);
  const picked = (pickedState ?? d?.myHolds ?? []).filter((s) => !gone.has(s));
  const atLimit = room > 0 && picked.length >= room;
  // A show that is closed, sold out or already started takes no bookings: say so up front instead of at "Lock Seats".
  const closed = !!d && (d.show.status !== "OPEN" || q.dataUpdatedAt >= d.show.startsAtMs); // dataUpdatedAt = when the map was last fetched (every 4 s)

  // Tell the server what is picked so other students see it as "being booked". A seat refused there (someone was a moment ahead) is dropped.
  async function sendHold(seats: string[]) {
    try {
      if (bookedRef.current) return;
      const r = await api<HoldAnswer>(`/api/college/student/me/shows/${id}/hold`, "POST", { seatIds: seats });
      // The seats may have been locked for this student while the request was on its way: nothing to report then.
      if (bookedRef.current) return;
      const lost = r.rejected.filter((x) => x.reason !== "LIMIT").map((x) => x.seat);
      if (lost.length > 0) {
        setPicked((p) => (p ?? seats).filter((s) => !lost.includes(s)));
        pickedRef.current = pickedRef.current.filter((s) => !lost.includes(s));
        setNotice(`${lost.join(", ")} ${lost.length === 1 ? "is" : "are"} being booked by another student. Pick another seat.`);
        qc.invalidateQueries({ queryKey: ["student-show", id] });
      }
    } catch { /* a failed hold only means others do not see the pick yet; locking checks everything again */ }
  }
  useEffect(() => {
    if (d && pickedState === null) pickedRef.current = d.myHolds;
  }, [d, pickedState]);
  // Keep the picks alive while the page is open; give them back when it closes.
  useEffect(() => {
    const t = setInterval(() => { if (pickedRef.current.length > 0 && !bookedRef.current) sendHold(pickedRef.current); }, 30_000);
    return () => {
      clearInterval(t);
      if (holdTimer.current) clearTimeout(holdTimer.current);
      if (pickedRef.current.length > 0 && !bookedRef.current) {
        fetch(`/api/college/student/me/shows/${id}/hold`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ seatIds: [] }), keepalive: true }).catch(() => undefined);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  function toggle(seat: string) {
    if (busy || bookedRef.current) return; // the seats of a request in flight never change: a changed pick would start a second booking
    keyRef.current = null; // different seats = a different request
    setNotice("");
    let next: string[];
    if (picked.includes(seat)) next = picked.filter((s) => s !== seat);
    else if (picked.length >= room) return; // at the limit: the seats already show a blocked cursor, nothing to announce
    else next = [...picked, seat];
    setPicked(next);
    pickedRef.current = next;
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => sendHold(next), 250);
  }
  async function book() {
    if (busy || closed) return;
    setBusy(true);
    if (holdTimer.current) clearTimeout(holdTimer.current);
    bookedRef.current = true; // no more "picked" updates from here: a late one would call the student's own seats "being booked by another student"
    keyRef.current ??= newIdempotencyKey();
    try {
      await apiRetry(`/api/college/student/me/shows/${id}/book`, "POST", { seatIds: picked }, { "Idempotency-Key": keyRef.current });
      keyRef.current = null;
      setNotice("");
      setPicked([]); pickedRef.current = [];
      qc.invalidateQueries({ queryKey: ["student-theatre-tickets"] });
      qc.invalidateQueries({ queryKey: ["student-shows"] });
      setLockedSeats(picked);
    } catch (e) {
      bookedRef.current = false;
      toast({ variant: "destructive", title: (e as Error).message });
      // The outcome is unknown after a network or busy failure: keep the id so pressing the button again cannot book twice.
      if (!isRetryable(e)) { keyRef.current = null; setPicked([]); pickedRef.current = []; }
      qc.invalidateQueries({ queryKey: ["student-show", id] });
    } finally { setBusy(false); }
  }

  if (q.isError || !d) {
    return (
      <div className="space-y-6">
        <PageHeader title="Select Seats" backHref="/student/shows" />
        {q.isError
          ? <p className="text-sm text-destructive">{(q.error as Error).message}</p>
          : <p className="text-sm text-muted-foreground">Loading seats...</p>}
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <PageHeader backHref="/student/shows" title={d.show.movieName} description={`${fmtWhen(d.show.startsAtMs)} - choose up to ${d.show.maxSeatsPerStudent} seat${d.show.maxSeatsPerStudent === 1 ? "" : "s"}${d.mine.length ? ` (you already hold ${d.mine.length})` : ""}`} />
      <Card><CardContent className="p-4 sm:p-6">
        <SeatMap rows={d.show.rows} seatsPerRow={d.show.seatsPerRow} rowSeats={d.show.rowSeats} blocked={d.show.blockedSeats} taken={d.taken} mine={d.mine} heldByOthers={d.heldByOthers} atLimit={atLimit} selected={picked} onToggle={room > 0 && !busy && !closed ? toggle : undefined} />
      </CardContent></Card>
      <div className="sticky bottom-3 flex items-center gap-3 rounded-xl border bg-background p-3 shadow">
        <span className="flex-1 text-sm">
          {closed ? <span className="text-destructive">Booking for this show is closed.</span>
            : notice ? <span className="text-orange-700">{notice}</span>
            : picked.length ? `Seats: ${picked.join(", ")}${atLimit ? ` (the most you can book: ${d.show.maxSeatsPerStudent})` : ""}`
            : room > 0 ? "Tap a seat to select it." : "You hold the most seats allowed for this show."}
        </span>
        <Button disabled={busy || closed || picked.length === 0} onClick={book}>Lock {picked.length || ""} Seat{picked.length === 1 ? "" : "s"}</Button>
      </div>
      {lockedSeats && <Confetti />}
      <Dialog open={!!lockedSeats} onOpenChange={(o) => { if (!o) router.push("/student/shows"); }}>
        <DialogContent onInteractOutside={(e) => e.preventDefault()} className="w-[calc(100vw-2rem)] mx-0 rounded-2xl sm:w-full max-w-sm text-center">
          <DialogHeader className="items-center space-y-3 text-center sm:text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary ring-8 ring-primary/5" aria-hidden><Ticket className="h-8 w-8" /></span>
            <DialogTitle className="text-xl">Your Seats Are Locked!</DialogTitle>
            <DialogDescription>
              {lockedSeats?.length === 1 ? "Seat" : "Seats"} {lockedSeats?.join(", ")} {lockedSeats?.length === 1 ? "is" : "are"} yours. Go to <strong>My Tickets</strong> to see your QR {lockedSeats?.length === 1 ? "ticket" : "tickets"}.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="sm:justify-center"><Button autoFocus onClick={() => { sessionStorage.setItem("theatre-open-tab", "tickets"); router.push("/student/shows?tab=tickets"); }}>Go to My Tickets</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
