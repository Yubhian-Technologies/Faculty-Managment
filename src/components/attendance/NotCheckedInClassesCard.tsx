"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/store/authStore";
import { UserX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { NotCheckedInAnswer } from "@/lib/attendance/notCheckedInClassesServer";

// Teachers Not Checked In (class in-charge on the faculty home, HOD on the dashboard): teachers of the viewer's classes
// who haven't checked in after the late cut-off, with the classes still to come - each with Adjust Class (the
// arrange-for-a-colleague form on that period). Hidden while there is nobody to list.
export function NotCheckedInClassesCard() {
  // Only a faculty / HOD login can have such classes (the route answers no one else); a refusal shows nothing.
  const role = useAuthStore((s) => s.user?.role);
  const q = useQuery({
    queryKey: ["not-checked-in-classes"],
    queryFn: async () => {
      const r = await fetch("/api/college/attendance/not-checked-in-classes");
      if (r.status === 401 || r.status === 403) return null;
      if (!r.ok) throw new Error("load");
      return (await r.json()) as NotCheckedInAnswer;
    },
    enabled: role === "PANEL_MEMBER" || role === "HOD",
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  const teachers = q.data?.teachers ?? [];
  if (!q.data?.ready || teachers.length === 0) return null;

  return (
    <Card className="rounded-2xl border-amber-300 dark:border-amber-800">
      <CardContent className="p-5">
        <div className="mb-3 flex items-start gap-2">
          <UserX className="mt-0.5 h-4 w-4 text-amber-600" />
          <div>
            <h2 className="text-base font-semibold">Teachers Not Checked In</h2>
            <p className="text-sm text-muted-foreground">Faculty Not Checked In by {q.data.lateAfter} – Upcoming Classes in Their Sections</p>
            <p className="text-sm text-muted-foreground">Arrange a colleague for the class if needed.</p>
          </div>
        </div>
        <div className="divide-y rounded-lg border">
          {teachers.map((t) => (
            <div key={t.facultyId} className="space-y-2 px-3 py-2.5">
              <p className="text-sm font-medium">
                {t.name}
                {t.department && <span className="font-normal text-muted-foreground"> · {t.department}</span>}
                {t.permittedUntil && <span className="ml-1.5 rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-300">Permission till {t.permittedUntil}</span>}
              </p>
              {t.periods.map((p) => (
                <div key={p.slotId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">P{p.periodNumber} · {p.start}-{p.end} · {p.subject} · {p.sectionLabel}</span>
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/leave/adjustments?for=${encodeURIComponent(t.facultyId)}&adjust=${encodeURIComponent(p.slotId)}`}>Adjust Class</Link>
                  </Button>
                </div>
              ))}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
