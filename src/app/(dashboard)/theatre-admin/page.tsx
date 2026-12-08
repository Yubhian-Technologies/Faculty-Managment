"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck, Receipt, Ticket } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Kpi, Panel } from "@/components/dashboard/DashboardParts";
import { Button } from "@/components/ui/button";
import { api, audienceLabel, fmtWhen } from "@/lib/theatre/client";
import type { TheatreFoodOrder, TheatreShow } from "@/types/theatre";

export default function TheatreAdminDashboardPage() {
  const shows = useQuery({ queryKey: ["theatre-shows"], queryFn: () => api<{ shows: TheatreShow[] }>("/api/college/theatre/shows") });
  const orders = useQuery({ queryKey: ["theatre-orders"], queryFn: () => api<{ orders: TheatreFoodOrder[] }>("/api/college/theatre/food-orders"), refetchInterval: 30_000 });
  const [now] = useState(() => Date.now());
  const upcoming = (shows.data?.shows ?? []).filter((s) => s.status !== "CANCELLED" && s.endsAtMs > now).sort((a, b) => a.startsAtMs - b.startsAtMs);
  const booked = upcoming.reduce((a, s) => a + (s.bookedCount ?? 0), 0);
  const waiting = (orders.data?.orders ?? []).filter((o) => o.status === "PLACED" || o.status === "PREPARING").length;
  return (
    <div className="space-y-5">
      <PageHeader title="Theatre Dashboard" description="Hostel movie shows, seat bookings and food orders." actions={<Button asChild><Link href="/theatre-admin/shows/new">New Show</Link></Button>} />
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Kpi icon={CalendarCheck} label="Upcoming Shows" loading={shows.isLoading} value={upcoming.length} href="/theatre-admin/shows" />
        <Kpi icon={Ticket} label="Seats Booked" loading={shows.isLoading} value={booked} sub="across upcoming shows" />
        <Kpi icon={Receipt} tone={waiting ? "crit" : undefined} label="Food Orders Waiting" loading={orders.isLoading} value={waiting} href="/theatre-admin/orders" />
      </section>
      <Panel title="Upcoming Shows" loading={shows.isLoading} href="/theatre-admin/shows" linkLabel="All shows">
        {upcoming.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No upcoming shows.</p> : (
          <ul className="divide-y text-sm">
            {upcoming.slice(0, 8).map((s) => (
              <li key={s.id}><Link href={`/theatre-admin/shows/${s.id}`} className="flex flex-wrap items-center gap-3 py-2 hover:bg-muted/40">
                <span className="flex-1 font-medium">{s.movieName}</span><span>{audienceLabel(s.audience)}</span><span className="text-muted-foreground">{fmtWhen(s.startsAtMs)}</span><span>{s.bookedCount ?? 0} booked</span><span>{s.status}</span>
              </Link></li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
