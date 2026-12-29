"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SectionPermissionsFeed } from "@/components/studentPermissions/SectionPermissionsFeed";
import { dmy } from "@/lib/utils";

// Class Representative: a student's view of THEIR class (read only). The place is given by the class in-charge and the
// data belongs to the section, so the next Class Representative sees all of it.

interface SectionInfo { id: string; name: string; department: string; year: number; courseName: string; inchargeName: string }
interface AttendanceRow { studentId: string; name: string; rollNumber: string; held: number; attended: number; percentage: number | null; absentToday: number[] }
interface AttendanceResponse { section: SectionInfo; date: string; students: AttendanceRow[] }
interface Leg { date?: string; day: string; periodNumber: number; sectionId: string; fromFacultyName: string; fromSubjectName: string; toFacultyName: string; toSubjectName: string }
interface Adjustment { id: string; kind: string; date: string; swapDate?: string; status: string; reason?: string; legs: Leg[] }
interface AdjustmentsResponse { section: SectionInfo; adjustments: Adjustment[] }

type Tab = "attendance" | "adjustments" | "permissions";

async function load<T>(part: string): Promise<T> {
  const res = await fetch(`/api/college/class-representative/overview?part=${part}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? "Unable to load this. Try again.");
  return body as T;
}

function AttendanceTab() {
  const { data, isLoading, error } = useQuery({ queryKey: ["cr", "attendance"], queryFn: () => load<AttendanceResponse>("attendance"), staleTime: 60_000 });
  const [belowOnly, setBelowOnly] = useState(false);
  if (isLoading) return <div className="h-40 rounded-lg border bg-muted/30 animate-pulse" />;
  if (error || !data) return <p className="text-sm text-destructive">{(error as Error | null)?.message ?? "Unable to load attendance."}</p>;
  const rows = data.students.filter((s) => !belowOnly || (s.percentage != null && s.percentage < 75));
  const absent = data.students.filter((s) => s.absentToday.length > 0);
  return (
    <div className="space-y-4">
      <Card><CardContent className="p-4 space-y-2">
        <p className="text-sm font-medium">Absent Today ({dmy(data.date)})</p>
        {absent.length === 0 ? <p className="text-sm text-muted-foreground">No one is marked absent so far today.</p> : (
          <ul className="text-sm space-y-1">
            {absent.map((s) => <li key={s.studentId}>{s.rollNumber} {s.name} <span className="text-muted-foreground">- period {s.absentToday.join(", ")}</span></li>)}
          </ul>
        )}
      </CardContent></Card>
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">This semester, so far. Posted classes only.</p>
        <Button variant={belowOnly ? "default" : "outline"} size="sm" onClick={() => setBelowOnly((v) => !v)}>Below 75%</Button>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left"><tr>
            <th className="p-2">Regd. No</th><th className="p-2">Name</th><th className="p-2 text-right">Held</th><th className="p-2 text-right">Attended</th><th className="p-2 text-right">%</th>
          </tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.studentId} className="border-t">
                <td className="p-2">{s.rollNumber}</td><td className="p-2">{s.name}</td>
                <td className="p-2 text-right">{s.held}</td><td className="p-2 text-right">{s.attended}</td>
                <td className={`p-2 text-right font-medium ${s.percentage != null && s.percentage < 75 ? "text-red-600" : ""}`}>{s.percentage == null ? "-" : `${s.percentage}%`}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">No students to show.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AdjustmentsTab() {
  const { data, isLoading, error } = useQuery({ queryKey: ["cr", "adjustments"], queryFn: () => load<AdjustmentsResponse>("adjustments"), staleTime: 60_000 });
  if (isLoading) return <div className="h-40 rounded-lg border bg-muted/30 animate-pulse" />;
  if (error || !data) return <p className="text-sm text-destructive">{(error as Error | null)?.message ?? "Unable to load class adjustments."}</p>;
  if (data.adjustments.length === 0) return <p className="text-sm text-muted-foreground">No class adjustments for your class in the last 30 days or coming up.</p>;
  return (
    <div className="space-y-3">
      {data.adjustments.map((a) => (
        <Card key={a.id}><CardContent className="p-4 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-sm">{a.swapDate && a.swapDate !== a.date ? `${dmy(a.date)} and ${dmy(a.swapDate)}` : dmy(a.date)}</span>
            <Badge variant="outline">{a.kind === "SWAP" ? "Swap" : "Adjustment"}</Badge>
            <Badge variant={a.status === "ACCEPTED" ? "default" : "secondary"}>{a.status.charAt(0) + a.status.slice(1).toLowerCase()}</Badge>
          </div>
          <ul className="text-sm space-y-1">
            {a.legs.filter((l) => l.sectionId === data.section.id).map((l, i) => (
              <li key={i}>{a.swapDate ? `${dmy(l.date ?? a.date)} · ` : ""}Period {l.periodNumber}: {l.fromSubjectName} ({l.fromFacultyName}) → {l.toSubjectName} ({l.toFacultyName})</li>
            ))}
          </ul>
          {a.reason && <p className="text-xs text-muted-foreground">Reason: {a.reason}</p>}
        </CardContent></Card>
      ))}
    </div>
  );
}

export type CrTab = Tab;

export function ClassRepresentativeView({ tab }: { tab: CrTab }) {
  const me = useQuery({ queryKey: ["cr", "me"], queryFn: () => load<{ isClassRepresentative: boolean; section?: SectionInfo }>("me"), staleTime: 60_000 });
  const section = me.data?.section;
  if (me.isLoading) return <div className="h-40 rounded-lg border bg-muted/30 animate-pulse" />;
  if (!me.data?.isClassRepresentative) {
    return <Card className="border-dashed"><CardContent className="p-6 text-center text-sm text-muted-foreground">You are not a Class Representative of your class. Your class in-charge gives this place.</CardContent></Card>;
  }
  const titles: Record<Tab, string> = { attendance: "Class Attendance", adjustments: "Class Adjustments", permissions: "Student Permissions" };
  return (
    <div className="space-y-6">
      <PageHeader
        title={titles[tab]}
        description={section ? `${section.courseName} · ${section.department} · Year ${section.year} · Section ${section.name}${section.inchargeName ? ` · Class In-charge: ${section.inchargeName}` : ""}` : ""}
      />
      {tab === "attendance" && <AttendanceTab />}
      {tab === "adjustments" && <AdjustmentsTab />}
      {tab === "permissions" && <SectionPermissionsFeed />}
    </div>
  );
}
