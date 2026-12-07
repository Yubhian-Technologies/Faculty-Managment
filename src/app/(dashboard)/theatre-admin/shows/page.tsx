"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { api, audienceLabel, fmtWhen } from "@/lib/theatre/client";
import type { TheatreShow } from "@/types/theatre";

export default function ShowsPage() {
  const q = useQuery({ queryKey: ["theatre-shows"], queryFn: () => api<{ shows: TheatreShow[] }>("/api/college/theatre/shows") });
  const shows = q.data?.shows ?? [];
  return (
    <div className="space-y-6">
      <PageHeader title="Shows" description="Movies for hostel students - each show is for boys or for girls." actions={<Button asChild><Link href="/theatre-admin/shows/new">New Show</Link></Button>} />
      {q.isError && <p className="text-sm text-destructive">{(q.error as Error).message}</p>}
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading shows...</p> : shows.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No shows yet. Create the first one.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shows.map((s) => (
            <Link key={s.id} href={`/theatre-admin/shows/${s.id}`}>
              <Card className="h-full transition hover:shadow-md"><CardContent className="flex gap-3 p-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {s.posterUrl ? <img src={s.posterUrl} alt="" className="h-28 w-20 rounded object-cover" /> : <div className="h-28 w-20 rounded bg-muted" />}
                <div className="min-w-0 space-y-1">
                  <p className="truncate font-semibold">{s.movieName}</p>
                  <p className="text-xs text-muted-foreground">{fmtWhen(s.startsAtMs)}</p>
                  <div className="flex flex-wrap gap-1"><Badge variant="outline">{audienceLabel(s.audience)}</Badge><Badge variant={s.status === "OPEN" ? "default" : "secondary"}>{s.status}</Badge></div>
                  <p className="text-xs text-muted-foreground">{s.bookedCount ?? 0} of {s.rows * s.seatsPerRow - (s.blockedSeats?.length ?? 0)} seats booked</p>
                </div>
              </CardContent></Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
