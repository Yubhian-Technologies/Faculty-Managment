"use client";

import { use, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BackButton } from "@/components/theatre/BackButton";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SeatMap } from "@/components/theatre/SeatMap";
import { toast } from "@/hooks/useToast";
import { api, apiRetry, fmtWhen, isRetryable, newIdempotencyKey } from "@/lib/theatre/client";

interface Map { show: { id: string; movieName: string; posterUrl: string; startsAtMs: number; endsAtMs: number; rows: number; seatsPerRow: number; rowSeats: number[] | null; blockedSeats: string[]; maxSeatsPerStudent: number }; taken: string[]; mine: string[] }

export default function SelectSeatsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["student-show", id], queryFn: () => api<Map>(`/api/college/student/me/shows/${id}`), refetchInterval: 20_000 });
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // One id per "Lock Seats" intent. A retry (slow network, double tap) reuses it and gets the same tickets, never a second booking.
  const keyRef = useRef<string | null>(null);
  const d = q.data;
  const room = d ? d.show.maxSeatsPerStudent - d.mine.length : 0;

  function toggle(seat: string) {
    keyRef.current = null; // different seats = a different request
    setPicked((p) => {
      if (p.includes(seat)) return p.filter((s) => s !== seat);
      if (p.length >= room) { toast({ variant: "destructive", title: `You can book ${d?.show.maxSeatsPerStudent} seat${d?.show.maxSeatsPerStudent === 1 ? "" : "s"} for this show.` }); return p; }
      return [...p, seat];
    });
  }
  async function book() {
    setBusy(true);
    keyRef.current ??= newIdempotencyKey();
    try {
      await apiRetry(`/api/college/student/me/shows/${id}/book`, "POST", { seatIds: picked }, { "Idempotency-Key": keyRef.current });
      keyRef.current = null;
      toast({ title: "Seats booked. Your QR ticket is ready." });
      qc.invalidateQueries({ queryKey: ["student-theatre-tickets"] });
      qc.invalidateQueries({ queryKey: ["student-shows"] });
      router.push("/student/shows");
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
      // The outcome is unknown after a network or busy failure: keep the id so pressing the button again cannot book twice.
      if (!isRetryable(e)) { keyRef.current = null; setPicked([]); }
      qc.invalidateQueries({ queryKey: ["student-show", id] });
    } finally { setBusy(false); }
  }

  if (q.isError) return <p className="text-sm text-destructive">{(q.error as Error).message}</p>;
  if (!d) return <p className="text-sm text-muted-foreground">Loading seats...</p>;
  return (
    <div className="space-y-6">
      <div className="-mb-3"><BackButton fallbackHref="/student/shows" /></div>
      <PageHeader title={d.show.movieName} description={`${fmtWhen(d.show.startsAtMs)} - choose up to ${d.show.maxSeatsPerStudent} seat${d.show.maxSeatsPerStudent === 1 ? "" : "s"}${d.mine.length ? ` (you already hold ${d.mine.length})` : ""}`} />
      <Card><CardContent className="p-4 sm:p-6">
        <SeatMap rows={d.show.rows} seatsPerRow={d.show.seatsPerRow} rowSeats={d.show.rowSeats} blocked={d.show.blockedSeats} taken={d.taken} mine={d.mine} selected={picked} onToggle={room > 0 ? toggle : undefined} />
      </CardContent></Card>
      <div className="sticky bottom-3 flex items-center gap-3 rounded-xl border bg-background p-3 shadow">
        <span className="flex-1 text-sm">{picked.length ? `Seats: ${picked.join(", ")}` : room > 0 ? "Tap a seat to select it." : "You hold the most seats allowed for this show."}</span>
        <Button disabled={busy || picked.length === 0} onClick={book}>Lock {picked.length || ""} Seat{picked.length === 1 ? "" : "s"}</Button>
      </div>
    </div>
  );
}
