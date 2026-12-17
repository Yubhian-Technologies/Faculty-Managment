"use client";

import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { api } from "@/lib/theatre/client";

type Res = { isRep: boolean; block?: string; myRoom?: string; students?: { name: string; regdNo: string; room: string; floor: number; bedNo: number }[] };

export default function HostelRepPage() {
  const q = useQuery({ queryKey: ["hostel-rep"], queryFn: () => api<Res>("/api/college/student/me/hostel-rep") });
  if (q.data && !q.data.isRep) return <p className="text-sm text-muted-foreground">You are not a hostel representative.</p>;
  return (
    <div className="space-y-4">
      <PageHeader title="Hostel Representative" description={q.data?.block ? `${q.data.block} · Room ${q.data.myRoom}` : "Students of your block."} />
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left"><th className="p-2">Room</th><th className="p-2">Floor</th><th className="p-2">Bed</th><th className="p-2">Name</th><th className="p-2">Regd. No</th></tr></thead>
          <tbody>
            {(q.data?.students ?? []).map((s, i) => <tr key={i} className="border-b last:border-0"><td className="p-2">{s.room}</td><td className="p-2">{s.floor === 0 ? "Ground" : s.floor}</td><td className="p-2">{s.bedNo}</td><td className="p-2">{s.name}</td><td className="p-2">{s.regdNo}</td></tr>)}
          </tbody>
        </table>
      </div>
    </div>
  );
}
