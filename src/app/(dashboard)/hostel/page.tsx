"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { api } from "@/lib/theatre/client";

type Ao = { students: { studentId: string }[]; blocks: { id: string; name: string; gender: string; beds: number; occupied: number; mine: number }[]; totals: { students: number } };

export default function HostelDashboard() {
  const ao = useQuery({ queryKey: ["hostel-ao"], queryFn: () => api<Ao>("/api/hostel/ao") });
  return (
    <div className="space-y-6">
      <PageHeader title="Hostel" description="Your college's students in the hostel." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Our Students in Hostel</p><p className="text-2xl font-semibold">{ao.data?.totals.students ?? 0}</p></div>
      </div>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {(ao.data?.blocks ?? []).map((b) => (
          <div key={b.id} className="rounded-xl border bg-card p-4">
            <p className="font-semibold">{b.name} <span className="text-xs text-muted-foreground">({b.gender === "BOYS" ? "Boys" : "Girls"})</span></p>
            <p className="text-sm">{b.mine} of our students · {b.occupied} of {b.beds} beds filled</p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-4">
        <Link href="/hostel/students" className="text-sm text-primary underline">View Hostel Students</Link>
        <Link href="/hostel/incidents" className="text-sm text-primary underline">View Incident Reports</Link>
      </div>
    </div>
  );
}
