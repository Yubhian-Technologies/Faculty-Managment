"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { api, audienceLabel, delayLabel, fmtWhen } from "@/lib/theatre/client";
import { effectiveShowStatus, totalSeats } from "@/lib/theatre/rules";
import { ShowPoster } from "@/components/theatre/ShowPoster";
import { ShowCarousel, ShowSlot } from "@/components/theatre/ShowCarousel";
import type { TheatreShow } from "@/types/theatre";

function ShowCard({ s, past, now }: { s: TheatreShow; past?: boolean; now: number }) {
  const eff = effectiveShowStatus(s, now);
  return (
    <Link href={`/theatre-admin/shows/${s.id}`} className="block h-full">
      <Card className={`h-full overflow-hidden transition hover:shadow-md ${past ? "opacity-70" : ""}`}>
        <ShowPoster url={s.posterUrl} name={s.movieName} />
        <CardContent className="space-y-1.5 p-2.5 sm:space-y-2 sm:p-4">
          <p className="truncate text-sm font-semibold sm:text-base">{s.movieName}</p>
          <p className="text-[11px] text-muted-foreground sm:text-xs">{fmtWhen(s.startsAtMs)}</p>
          <div className="flex flex-wrap gap-1 [&>*]:px-1.5 [&>*]:py-0 [&>*]:text-[10px] sm:[&>*]:px-2.5 sm:[&>*]:py-0.5 sm:[&>*]:text-xs">
            <Badge variant="outline">{audienceLabel(s.audience)}</Badge>
            {!!s.delayedByMin && !past && <Badge variant="outline" className="border-amber-500 text-amber-700">Delayed {delayLabel(s.delayedByMin)}</Badge>}
            <Badge variant={eff === "OPEN" && !past ? "default" : "secondary"}>{eff}</Badge>
          </div>
          <p className="text-[11px] text-muted-foreground sm:text-xs">{s.bookedCount ?? 0} of {totalSeats(s)} seats booked</p>
        </CardContent>
      </Card>
    </Link>
  );
}

export default function ShowsPage() {
  const q = useQuery({ queryKey: ["theatre-shows"], queryFn: () => api<{ shows: TheatreShow[] }>("/api/college/theatre/shows") });
  const [now] = useState(() => Date.now());
  const [showPast, setShowPast] = useState(false);
  const shows = q.data?.shows ?? [];
  // Shows that are over (or cancelled) are kept apart so the current ones are easy to see.
  const current = shows.filter((s) => s.status !== "CANCELLED" && s.endsAtMs > now).sort((a, b) => a.startsAtMs - b.startsAtMs);
  const past = shows.filter((s) => s.status === "CANCELLED" || s.endsAtMs <= now).sort((a, b) => b.startsAtMs - a.startsAtMs);
  return (
    <div className="space-y-6">
      <PageHeader title="Shows" description="Movies for hostel students - each show is for boys or for girls." actions={<Button asChild><Link href="/theatre-admin/shows/new">New Show</Link></Button>} />
      {q.isError && <p className="text-sm text-destructive">{(q.error as Error).message}</p>}
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading shows...</p> : shows.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No shows yet. Create the first one.</p>
      ) : (
        <>
          <h2 className="font-semibold">Upcoming and Running ({current.length})</h2>
          {current.length === 0 ? <p className="text-sm text-muted-foreground">No upcoming shows.</p> : (
            <ShowCarousel>{current.map((s) => <ShowSlot key={s.id}><ShowCard s={s} now={now} /></ShowSlot>)}</ShowCarousel>
          )}
          {/* Finished and cancelled shows stay out of the way until asked for. */}
          {past.length > 0 && (
            <div className="space-y-4 pt-2">
              <Button variant="outline" size="sm" onClick={() => setShowPast((v) => !v)} aria-expanded={showPast}>{showPast ? "Hide" : "Show"} Past Shows ({past.length})</Button>
              {showPast && <ShowCarousel>{past.map((s) => <ShowSlot key={s.id}><ShowCard s={s} past now={now} /></ShowSlot>)}</ShowCarousel>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
