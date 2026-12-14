"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/useToast";
import { istDateKey } from "@/lib/attendance/istTime";
import { api } from "@/lib/theatre/client";
import type { BlockAttendanceRow } from "@/lib/hostel/attendance";
import type { BlockSummary } from "@/lib/hostel/server";
import type { HostelAttendanceStatus } from "@/types/hostel";
import type { HostelMode } from "./HostelConsole";

const sel = "h-9 rounded-md border bg-background px-2 text-sm";
const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request.", variant: "destructive" });

type Resp = {
  date: string;
  blockId: string;
  rows: BlockAttendanceRow[];
  caretakers: { id: string; name: string; role: string }[];
  summary: { total: number; inCount: number; outCount: number; unmarkedCount: number };
};

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
}

export function HostelAttendanceTab({
  mode,
  blocks,
  detailBase,
}: {
  mode: HostelMode;
  blocks: BlockSummary[];
  detailBase: string;
}) {
  const canMark = mode === "warden";
  const [date, setDate] = useState(() => istDateKey());
  const [blockId, setBlockId] = useState("");
  const [q, setQ] = useState("");
  const [onBehalfOf, setOnBehalfOf] = useState("");
  const [draft, setDraft] = useState<Record<string, HostelAttendanceStatus>>({});
  const [saving, setSaving] = useState(false);

  const activeBlockId = blockId || blocks[0]?.id || "";
  const query = useQuery({
    queryKey: ["hostel", "attendance", date, activeBlockId],
    enabled: !!activeBlockId,
    refetchOnMount: "always",
    queryFn: () => api<Resp>(`/api/hostel/attendance?date=${encodeURIComponent(date)}&blockId=${encodeURIComponent(activeBlockId)}`),
  });

  const rows = useMemo(() => {
    const text = q.trim().toLowerCase();
    return (query.data?.rows ?? []).filter(
      (r) => !text || `${r.name} ${r.regdNo} ${r.roomNo} ${r.collegeName}`.toLowerCase().includes(text),
    );
  }, [query.data, q]);

  const draftCount = Object.keys(draft).length;

  function setStatus(collegeId: string, studentId: string, status: HostelAttendanceStatus) {
    setDraft((prev) => ({ ...prev, [`${collegeId}__${studentId}`]: status }));
  }

  function markAllUnmarked(status: HostelAttendanceStatus) {
    const next = { ...draft };
    for (const r of rows) {
      const k = `${r.collegeId}__${r.studentId}`;
      if (!r.record && !next[k]) next[k] = status;
    }
    setDraft(next);
  }

  async function saveChanges() {
    const entries = Object.entries(draft).map(([k, status]) => {
      const [collegeId, studentId] = k.split("__");
      return { collegeId, studentId, status };
    });
    if (!entries.length) return;
    setSaving(true);
    try {
      const out = await api<{ saved: number }>("/api/hostel/attendance", "POST", {
        date,
        blockId: activeBlockId,
        entries,
        ...(onBehalfOf ? { onBehalfOfCaretakerId: onBehalfOf } : {}),
      });
      toast({ title: `Saved attendance for ${out.saved} student${out.saved === 1 ? "" : "s"}.` });
      setDraft({});
      query.refetch();
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  }

  async function resetPasskey(collegeId: string, studentId: string, name: string) {
    if (!confirm(`Reset ${name}'s registered phone passkey so they can register a new phone?`)) return;
    try {
      const res = await api<{ removed: number }>("/api/hostel/attendance/reset-passkey", "POST", { collegeId, studentId });
      toast({ title: res.removed > 0 ? `Reset phone passkey for ${name}.` : `${name} had no registered phone passkey.` });
    } catch (e) {
      fail(e);
    }
  }

  const summary = query.data?.summary ?? { total: 0, inCount: 0, outCount: 0, unmarkedCount: 0 };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input type="date" className="w-40" value={date} onChange={(e) => { setDate(e.target.value); setDraft({}); }} />
        <select className={sel} value={activeBlockId} onChange={(e) => { setBlockId(e.target.value); setDraft({}); }}>
          {blocks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <Input className="max-w-xs" placeholder="Search name, Regd. No, room, college" value={q} onChange={(e) => setQ(e.target.value)} />
        {canMark && (
          <select className={sel} value={onBehalfOf} onChange={(e) => setOnBehalfOf(e.target.value)}>
            <option value="">Marking as: Myself (Warden)</option>
            {(query.data?.caretakers ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                On behalf of: {c.name} ({c.role === "CARETAKER" ? "Caretaker" : "Ayah"})
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2 text-xs">
          <Badge variant="outline">Total: {summary.total}</Badge>
          <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">In: {summary.inCount}</Badge>
          <Badge variant="destructive">Out: {summary.outCount}</Badge>
          <Badge variant="secondary">Unmarked: {summary.unmarkedCount}</Badge>
        </div>

        {canMark && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => markAllUnmarked("IN")} disabled={!rows.length}>
              Mark Unmarked In
            </Button>
            <Button size="sm" variant="outline" onClick={() => markAllUnmarked("OUT")} disabled={!rows.length}>
              Mark Unmarked Out
            </Button>
            <Button size="sm" onClick={saveChanges} disabled={!draftCount || saving}>
              {saving ? "Saving..." : `Save Attendance${draftCount ? ` (${draftCount})` : ""}`}
            </Button>
          </div>
        )}
      </div>

      {!blocks.length && <p className="text-sm text-muted-foreground">No hostel blocks available.</p>}

      {query.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{query.error instanceof Error ? query.error.message : "Unable to load attendance."}</span>
          <Button size="sm" variant="outline" onClick={() => query.refetch()}>Retry</Button>
        </div>
      )}

      {!!blocks.length && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left">
                <th className="p-2.5">Room / Bed</th>
                <th className="p-2.5">Student</th>
                <th className="p-2.5">College</th>
                <th className="p-2.5">Status</th>
                <th className="p-2.5">Marked By</th>
                {canMark && <th className="p-2.5 text-right">Action</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const k = `${r.collegeId}__${r.studentId}`;
                const shown = draft[k] ?? r.record?.status ?? null;
                const isDirty = k in draft;
                return (
                  <tr key={k} className="border-b last:border-0">
                    <td className="p-2.5 whitespace-nowrap">
                      {r.roomNo} · Bed {r.bedNo}
                    </td>
                    <td className="p-2.5">
                      <Link href={`${detailBase}/${r.collegeId}/${r.studentId}`} className="font-medium text-primary hover:underline">
                        {r.name}
                      </Link>
                      {r.regdNo && <span className="text-xs text-muted-foreground ml-1.5">{r.regdNo}</span>}
                    </td>
                    <td className="p-2.5 text-xs text-muted-foreground">{r.collegeName}</td>
                    <td className="p-2.5">
                      {shown === "IN" ? (
                        <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">{isDirty ? "In (unsaved)" : "In"}</Badge>
                      ) : shown === "OUT" ? (
                        <Badge variant="destructive">{isDirty ? "Out (unsaved)" : "Out"}</Badge>
                      ) : (
                        <Badge variant="secondary">Unmarked</Badge>
                      )}
                    </td>
                    <td className="p-2.5 text-xs text-muted-foreground">
                      {r.record ? (
                        <>
                          {r.record.source === "PASSKEY"
                            ? "Student (Passkey + Location)"
                            : r.record.onBehalfOfCaretakerName
                              ? `${r.record.markedByName} · via ${r.record.onBehalfOfCaretakerName}`
                              : `Warden (${r.record.markedByName})`}
                          {" · "}
                          {formatTime(r.record.markedAtMs)}
                        </>
                      ) : "—"}
                    </td>
                    {canMark && (
                      <td className="p-2.5 text-right whitespace-nowrap space-x-1.5">
                        <Button
                          size="sm"
                          variant={shown === "IN" ? "default" : "outline"}
                          className="h-7 px-2.5 text-xs"
                          onClick={() => setStatus(r.collegeId, r.studentId, "IN")}
                        >
                          In
                        </Button>
                        <Button
                          size="sm"
                          variant={shown === "OUT" ? "destructive" : "outline"}
                          className="h-7 px-2.5 text-xs"
                          onClick={() => setStatus(r.collegeId, r.studentId, "OUT")}
                        >
                          Out
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-muted-foreground"
                          onClick={() => resetPasskey(r.collegeId, r.studentId, r.name)}
                        >
                          Reset Phone
                        </Button>
                      </td>
                    )}
                  </tr>
                );
              })}
              {!rows.length && (
                <tr>
                  <td className="p-4 text-muted-foreground" colSpan={canMark ? 6 : 5}>
                    {query.isLoading ? "Loading..." : "No allotted students in this block."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
