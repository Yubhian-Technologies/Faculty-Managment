"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { istDateKey } from "@/lib/attendance/istTime";
import { HOSTEL_ATTENDANCE_ENABLED } from "@/lib/hostel/rules";
import { api } from "@/lib/theatre/client";
import { CollegeIncidentReportsView } from "@/components/hostel/CollegeIncidentReportsView";
import type { HostelAttendanceRecord } from "@/types/hostel";

type Row = {
  studentId: string;
  name: string;
  regdNo: string;
  block: string;
  room: string;
  bedNo: number;
  ac: boolean;
  record?: HostelAttendanceRecord | null;
};

type AttResp = {
  date: string;
  rows: Row[];
  summary: { total: number; inCount: number; outCount: number; unmarkedCount: number };
};

type AoResp = {
  students: Row[];
};

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
}

export default function HostelStudentsPage() {
  const [tab, setTab] = useState<"students" | "incidents">("students");
  const [q, setQ] = useState("");
  const [date, setDate] = useState(() => istDateKey());

  const ao = useQuery({
    queryKey: ["hostel-ao"],
    enabled: !HOSTEL_ATTENDANCE_ENABLED,
    queryFn: () => api<AoResp>("/api/hostel/ao"),
  });

  const att = useQuery({
    queryKey: ["hostel-ao-attendance", date],
    enabled: HOSTEL_ATTENDANCE_ENABLED,
    queryFn: () => api<AttResp>(`/api/hostel/ao/attendance?date=${encodeURIComponent(date)}`),
  });

  const rows = useMemo(() => {
    const source = HOSTEL_ATTENDANCE_ENABLED ? (att.data?.rows ?? []) : (ao.data?.students ?? []);
    const text = q.trim().toLowerCase();
    return source.filter(
      (s) => !text || `${s.name} ${s.regdNo} ${s.block} ${s.room}`.toLowerCase().includes(text),
    );
  }, [ao.data, att.data, q]);

  const summary = att.data?.summary ?? { total: 0, inCount: 0, outCount: 0, unmarkedCount: 0 };
  const isLoading = HOSTEL_ATTENDANCE_ENABLED ? att.isLoading : ao.isLoading;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Hostel Students"
        description={
          HOSTEL_ATTENDANCE_ENABLED
            ? "Students of your college who have a hostel room, with daily hostel attendance."
            : "Students of your college who have a hostel room."
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant={tab === "students" ? "default" : "outline"} onClick={() => setTab("students")}>
            Hostel Students
          </Button>
          <Button size="sm" variant={tab === "incidents" ? "default" : "outline"} onClick={() => setTab("incidents")}>
            Incident Reports
          </Button>
          {tab === "students" && HOSTEL_ATTENDANCE_ENABLED && (
            <Input type="date" className="w-40" value={date} onChange={(e) => setDate(e.target.value)} />
          )}
          {tab === "students" && (
            <Input className="max-w-xs" placeholder="Search name, Regd. No, block, room" value={q} onChange={(e) => setQ(e.target.value)} />
          )}
        </div>
        {tab === "students" && HOSTEL_ATTENDANCE_ENABLED && (
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge variant="outline">Total: {summary.total}</Badge>
            <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">In: {summary.inCount}</Badge>
            <Badge variant="destructive">Out: {summary.outCount}</Badge>
            <Badge variant="secondary">Unmarked: {summary.unmarkedCount}</Badge>
          </div>
        )}
      </div>

      {tab === "incidents" ? (
        <CollegeIncidentReportsView />
      ) : (
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left bg-muted/40">
              <th className="p-2.5">Regd. No</th>
              <th className="p-2.5">Name</th>
              <th className="p-2.5">Block</th>
              <th className="p-2.5">Room</th>
              <th className="p-2.5">Bed</th>
              <th className="p-2.5">Type</th>
              {HOSTEL_ATTENDANCE_ENABLED && (
                <>
                  <th className="p-2.5">Attendance ({date})</th>
                  <th className="p-2.5">Marked By</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.studentId} className="border-b last:border-0">
                <td className="p-2.5">{s.regdNo || "—"}</td>
                <td className="p-2.5 font-medium">{s.name}</td>
                <td className="p-2.5">{s.block}</td>
                <td className="p-2.5">{s.room}</td>
                <td className="p-2.5">{s.bedNo}</td>
                <td className="p-2.5"><Badge variant="outline">{s.ac ? "AC" : "Non-AC"}</Badge></td>
                {HOSTEL_ATTENDANCE_ENABLED && (
                  <>
                    <td className="p-2.5">
                      {s.record ? (
                        <Badge className={s.record.status === "IN" ? "bg-emerald-600 text-white hover:bg-emerald-600" : ""} variant={s.record.status === "OUT" ? "destructive" : "default"}>
                          {s.record.status}
                        </Badge>
                      ) : (
                        <Badge variant="secondary">Unmarked</Badge>
                      )}
                    </td>
                    <td className="p-2.5 text-xs text-muted-foreground">
                      {s.record ? (
                        <>
                          {s.record.source === "PASSKEY"
                            ? "Student (Passkey)"
                            : s.record.onBehalfOfCaretakerName
                              ? `${s.record.markedByName} · ${s.record.onBehalfOfCaretakerName}`
                              : `Warden (${s.record.markedByName})`}
                          {" · "}
                          {formatTime(s.record.markedAtMs)}
                        </>
                      ) : "—"}
                    </td>
                  </>
                )}
              </tr>
            ))}
            {!rows.length && <tr><td className="p-4 text-muted-foreground" colSpan={HOSTEL_ATTENDANCE_ENABLED ? 8 : 6}>{isLoading ? "Loading..." : "No students found."}</td></tr>}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
}
