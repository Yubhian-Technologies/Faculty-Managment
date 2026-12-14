"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { HostelIncidentReport } from "@/types/hostel";

const sel = "h-9 rounded-md border bg-background px-2 text-sm";

export function IncidentReportList({
  incidents,
  isLoading,
  isError,
  errorMessage,
  onRetry,
  blocks,
  studentHref,
  onEdit,
}: {
  incidents: HostelIncidentReport[];
  isLoading: boolean;
  isError: boolean;
  errorMessage?: string;
  onRetry: () => void;
  blocks?: { id: string; name: string }[];
  studentHref?: (r: HostelIncidentReport) => string;
  onEdit?: (r: HostelIncidentReport) => void;
}) {
  const [date, setDate] = useState("");
  const [blockId, setBlockId] = useState("");
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");

  const filtered = useMemo(() => {
    const text = q.trim().toLowerCase();
    return incidents.filter((r) => {
      if (date && r.date !== date) return false;
      if (blockId && r.blockId !== blockId) return false;
      if (status && r.status !== status) return false;
      if (text) {
        const hay = `${r.studentName} ${r.regdNo} ${r.roomNo} ${r.blockName} ${r.collegeName} ${r.whatHappened} ${r.actionTaken} ${r.category ?? ""}`.toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
  }, [incidents, date, blockId, status, q]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input type="date" className="w-40" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Filter by date" />
        {date && (
          <Button size="sm" variant="ghost" onClick={() => setDate("")}>All Dates</Button>
        )}
        {blocks && blocks.length > 0 && (
          <select className={sel} value={blockId} onChange={(e) => setBlockId(e.target.value)} aria-label="Filter by block">
            <option value="">All Blocks</option>
            {blocks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
        <select className={sel} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All Statuses</option>
          <option value="OPEN">Open</option>
          <option value="RESOLVED">Resolved</option>
        </select>
        <Input className="max-w-xs" placeholder="Search student, Regd. No, room, incident" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{errorMessage || "Unable to load incident reports."}</span>
          <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>
        </div>
      )}

      <div className="space-y-3">
        {filtered.map((r) => (
          <div key={r.id} className="rounded-xl border bg-card p-4 space-y-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-muted-foreground">
                    {r.date}{r.time ? ` · ${r.time}` : ""}
                  </span>
                  {r.category && <Badge variant="outline">{r.category}</Badge>}
                  <Badge variant={r.status === "RESOLVED" ? "secondary" : "destructive"}>{r.status}</Badge>
                </div>
                <p className="text-base font-semibold">
                  {studentHref ? (
                    <Link href={studentHref(r)} className="text-primary hover:underline">{r.studentName}</Link>
                  ) : (
                    r.studentName
                  )}
                  {r.regdNo ? <span className="text-sm font-normal text-muted-foreground"> · {r.regdNo}</span> : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {[
                    r.collegeName,
                    r.course,
                    r.department,
                    r.year ? `Year ${r.year}` : null,
                    r.blockName || null,
                    r.roomNo ? `Room ${r.roomNo}` : "Unallotted",
                    r.floor !== null ? (r.floor === 0 ? "Ground Floor" : `Floor ${r.floor}`) : null,
                    r.bedNo ? `Bed ${r.bedNo}` : null,
                  ].filter(Boolean).join(" · ")}
                </p>
              </div>
              {onEdit && (
                <Button size="sm" variant="outline" onClick={() => onEdit(r)}>Update</Button>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 border-t pt-2.5 text-sm">
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">What Happened</p>
                <p className="mt-0.5 whitespace-pre-wrap">{r.whatHappened}</p>
              </div>
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Action Taken</p>
                <p className="mt-0.5 whitespace-pre-wrap">{r.actionTaken}</p>
              </div>
            </div>

            <p className="text-[11px] text-muted-foreground">Recorded by {r.recordedByName}</p>
          </div>
        ))}

        {!filtered.length && !isError && (
          <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            {isLoading ? "Loading incident reports..." : "No daily incident reports found."}
          </div>
        )}
      </div>
    </div>
  );
}
