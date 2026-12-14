"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/theatre/client";

type Row = { studentId: string; name: string; regdNo: string; gender: string; bedNo: number; block: string; room: string; ac: boolean };

export default function HostelStudentsPage() {
  const [q, setQ] = useState("");
  const ao = useQuery({ queryKey: ["hostel-ao"], queryFn: () => api<{ students: Row[] }>("/api/hostel/ao") });
  const rows = (ao.data?.students ?? []).filter((s) => !q || `${s.name} ${s.regdNo}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-4">
      <PageHeader title="Hostel Students" description="Students of your college who have a hostel room." />
      <Input className="max-w-xs" placeholder="Search by name or Regd. No" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left"><th className="p-2">Regd. No</th><th className="p-2">Name</th><th className="p-2">Block</th><th className="p-2">Room</th><th className="p-2">Bed</th><th className="p-2">Type</th></tr></thead>
          <tbody>
            {rows.map((s) => <tr key={s.studentId} className="border-b last:border-0"><td className="p-2">{s.regdNo}</td><td className="p-2">{s.name}</td><td className="p-2">{s.block}</td><td className="p-2">{s.room}</td><td className="p-2">{s.bedNo}</td><td className="p-2">{s.ac ? "AC" : "Non-AC"}</td></tr>)}
            {!rows.length && <tr><td className="p-4 text-muted-foreground" colSpan={6}>{ao.isLoading ? "Loading..." : "No students found."}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
