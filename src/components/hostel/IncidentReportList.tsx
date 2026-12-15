"use client";

import type { MutableRefObject, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { downloadHostelIncidentReportPdf, studentsOfIncident } from "@/lib/pdf/hostelIncidentReportTemplate";
import type { HostelIncidentReport } from "@/types/hostel";

export function IncidentReportList({
  incidents,
  isLoading,
  isError,
  errorMessage,
  onRetry,
  blocks,
  colleges,
  studentHref,
  onEdit,
  rightAction,
  hideDownloadButton = false,
  downloadTriggerRef,
  onExportStateChange,
}: {
  incidents: HostelIncidentReport[];
  isLoading: boolean;
  isError: boolean;
  errorMessage?: string;
  onRetry: () => void;
  blocks?: { id: string; name: string }[];
  colleges?: { id: string; name: string }[];
  studentHref?: (r: HostelIncidentReport, studentId?: string) => string;
  onEdit?: (r: HostelIncidentReport) => void;
  rightAction?: ReactNode;
  hideDownloadButton?: boolean;
  downloadTriggerRef?: MutableRefObject<(() => void) | null>;
  onExportStateChange?: (state: { count: number; downloading: boolean }) => void;
}) {
  const [date, setDate] = useState("");
  const [collegeId, setCollegeId] = useState("ALL");
  const [blockId, setBlockId] = useState("ALL");
  const [status, setStatus] = useState("ALL");
  const [q, setQ] = useState("");
  const [downloading, setDownloading] = useState(false);

  const filtered = useMemo(() => {
    const text = q.trim().toLowerCase();
    return incidents.filter((r) => {
      if (date && r.date !== date) return false;
      if (collegeId !== "ALL" && r.collegeId !== collegeId) return false;
      if (blockId !== "ALL" && r.blockId !== blockId && !(r.blockIds ?? []).includes(blockId)) return false;
      if (status !== "ALL" && r.status !== status) return false;
      if (text) {
        const stuText = studentsOfIncident(r)
          .map((s) => `${s.studentName} ${s.regdNo} ${s.roomNo} ${s.blockName}`)
          .join(" ");
        const hay = `${stuText} ${r.collegeName} ${r.otherPersons ?? ""} ${r.whatHappened} ${r.actionTaken} ${r.category ?? ""}`.toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
  }, [incidents, date, collegeId, blockId, status, q]);

  const handleDownload = useCallback(async () => {
    if (filtered.length === 0) return;
    setDownloading(true);
    try {
      await downloadHostelIncidentReportPdf({
        incidents: filtered,
        filterDate: date || undefined,
      });
    } catch (e) {
      toast({
        title: e instanceof Error ? e.message : "Unable to generate PDF report.",
        variant: "destructive",
      });
    } finally {
      setDownloading(false);
    }
  }, [filtered, date]);

  useEffect(() => {
    if (!downloadTriggerRef) return;
    downloadTriggerRef.current = () => {
      void handleDownload();
    };
    return () => {
      downloadTriggerRef.current = null;
    };
  }, [downloadTriggerRef, handleDownload]);

  useEffect(() => {
    onExportStateChange?.({ count: filtered.length, downloading });
  }, [filtered.length, downloading, onExportStateChange]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3 flex-1">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="incident-filter-date" className="text-xs text-muted-foreground">Date</Label>
              {date && (
                <button
                  type="button"
                  onClick={() => setDate("")}
                  className="text-[11px] font-medium text-primary hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
            <Input
              id="incident-filter-date"
              type="date"
              className="w-full sm:w-44"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>

          {colleges && colleges.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="incident-filter-college" className="text-xs text-muted-foreground">College</Label>
              <Select value={collegeId} onValueChange={setCollegeId}>
                <SelectTrigger id="incident-filter-college" className="w-full sm:w-52 bg-background">
                  <SelectValue placeholder="All Colleges" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Colleges</SelectItem>
                  {colleges.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {blocks && blocks.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="incident-filter-block" className="text-xs text-muted-foreground">Hostel Block</Label>
              <Select value={blockId} onValueChange={setBlockId}>
                <SelectTrigger id="incident-filter-block" className="w-full sm:w-48 bg-background">
                  <SelectValue placeholder="All Blocks" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Blocks</SelectItem>
                  {blocks.map((b) => (
                    <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="incident-filter-status" className="text-xs text-muted-foreground">Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger id="incident-filter-status" className="w-full sm:w-40 bg-background">
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Statuses</SelectItem>
                <SelectItem value="OPEN">Open</SelectItem>
                <SelectItem value="RESOLVED">Resolved</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 flex-1 min-w-[220px] sm:max-w-sm">
            <Label htmlFor="incident-filter-search" className="text-xs text-muted-foreground">Search Reports</Label>
            <Input
              id="incident-filter-search"
              placeholder="Search student, Regd. No, room, incident"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>

        {(!hideDownloadButton || rightAction) && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!hideDownloadButton && (
              <Button
                type="button"
                variant="outline"
                disabled={filtered.length === 0 || downloading}
                onClick={handleDownload}
              >
                <Download className="h-4 w-4 mr-1.5" />
                {downloading ? "Downloading..." : "Download Report"}
              </Button>
            )}
            {rightAction}
          </div>
        )}
      </div>

      {isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{errorMessage || "Unable to load incident reports."}</span>
          <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>
        </div>
      )}

      <div className="space-y-3">
        {filtered.map((r) => {
          const studentList = studentsOfIncident(r);
          const multiple = studentList.length > 1;
          return (
            <div key={r.id} className="rounded-xl border bg-card p-4 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-muted-foreground">
                      {r.date}{r.time ? ` · ${r.time}` : ""}
                    </span>
                    {r.collegeName && <Badge variant="outline">{r.collegeName}</Badge>}
                    {r.category && <Badge variant="outline">{r.category}</Badge>}
                    <Badge variant={r.status === "RESOLVED" ? "secondary" : "destructive"}>{r.status}</Badge>
                  </div>

                  {!multiple ? (
                    <>
                      <p className="text-base font-semibold">
                        {studentHref ? (
                          <Link href={studentHref(r, studentList[0].studentId)} className="text-primary hover:underline">
                            {studentList[0].studentName}
                          </Link>
                        ) : (
                          studentList[0].studentName
                        )}
                        {studentList[0].regdNo ? (
                          <span className="text-sm font-normal text-muted-foreground"> · {studentList[0].regdNo}</span>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {[
                          studentList[0].course,
                          studentList[0].department,
                          studentList[0].year ? `Year ${studentList[0].year}` : null,
                          studentList[0].blockName || null,
                          studentList[0].roomNo ? `Room ${studentList[0].roomNo}` : "Unallotted",
                          studentList[0].floor !== null ? (studentList[0].floor === 0 ? "Ground Floor" : `Floor ${studentList[0].floor}`) : null,
                          studentList[0].bedNo ? `Bed ${studentList[0].bedNo}` : null,
                        ].filter(Boolean).join(" · ")}
                      </p>
                    </>
                  ) : (
                    <div className="space-y-1 pt-0.5">
                      <p className="text-xs font-medium text-muted-foreground">
                        Students Involved ({studentList.length})
                      </p>
                      <div className="space-y-1">
                        {studentList.map((s, idx) => (
                          <p key={s.studentId} className="text-sm">
                            <span className="text-muted-foreground mr-1">{idx + 1}.</span>
                            {studentHref ? (
                              <Link href={studentHref(r, s.studentId)} className="font-semibold text-primary hover:underline">
                                {s.studentName}
                              </Link>
                            ) : (
                              <span className="font-semibold">{s.studentName}</span>
                            )}
                            <span className="text-xs text-muted-foreground">
                              {" · "}
                              {[
                                s.regdNo,
                                s.department,
                                s.year ? `Year ${s.year}` : null,
                                s.blockName || null,
                                s.roomNo ? `Room ${s.roomNo}` : "Unallotted",
                                s.bedNo ? `Bed ${s.bedNo}` : null,
                              ].filter(Boolean).join(" · ")}
                            </span>
                          </p>
                        ))}
                      </div>
                    </div>
                  )}

                  {r.otherPersons && (
                    <p className="text-xs text-muted-foreground">
                      <span className="font-medium">Other persons involved:</span> {r.otherPersons}
                    </p>
                  )}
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
          );
        })}

        {!filtered.length && !isError && (
          <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            {isLoading
              ? "Loading incident reports..."
              : incidents.length === 0
                ? "No daily incident reports found."
                : "No incident reports match the current filters."}
          </div>
        )}
      </div>
    </div>
  );
}
