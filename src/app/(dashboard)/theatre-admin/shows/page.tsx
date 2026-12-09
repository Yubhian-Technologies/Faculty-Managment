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
import type { TheatreShow } from "@/types/theatre";

function ShowCard({ s, past, now }: { s: TheatreShow; past?: boolean; now: number }) {
  const eff = effectiveShowStatus(s, now);
  return (
    <Link href={`/theatre-admin/shows/${s.id}`} className="block h-full">
      <Card className={`h-full overflow-hidden transition hover:shadow-md ${past ? "opacity-70" : ""}`}>
        <ShowPoster url={s.posterUrl} name={s.movieName} />
        <CardContent className="space-y-2 p-4">
          <p className="truncate font-semibold">{s.movieName}</p>
          <p className="text-xs text-muted-foreground">{fmtWhen(s.startsAtMs)}</p>
          <div className="flex flex-wrap gap-1">
            <Badge variant="outline">{audienceLabel(s.audience)}</Badge>
            {!!s.delayedByMin && !past && <Badge variant="outline" className="border-amber-500 text-amber-700">Delayed {delayLabel(s.delayedByMin)}</Badge>}
            <Badge variant={eff === "OPEN" && !past ? "default" : "secondary"}>{eff}</Badge>
          </div>
          <p className="text-xs text-muted-foreground">{s.bookedCount ?? 0} of {totalSeats(s)} seats booked</p>
        </CardContent>
      </Card>
    </Link>
  );
}

export default function ShowsPage() {
  const q = useQuery({ queryKey: ["theatre-shows"], queryFn: () => api<{ shows: TheatreShow[] }>("/api/college/theatre/shows") });
  const [now] = useState(() => Date.now());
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
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{current.map((s) => <ShowCard key={s.id} s={s} now={now} />)}</div>
          )}
          {past.length > 0 && (
            <>
              <h2 className="pt-2 font-semibold">Past Shows ({past.length})</h2>
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{past.map((s) => <ShowCard key={s.id} s={s} past now={now} />)}</div>
            </>
          )}
        </>
      )}
    </div>
  );
}
