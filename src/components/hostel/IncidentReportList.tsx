"use client";

import type { MutableRefObject, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { istDateKey } from "@/lib/attendance/istTime";
import { downloadHostelIncidentReportPdf, studentsOfIncident } from "@/lib/pdf/hostelIncidentReportTemplate";
import type { HostelIncidentActionEntry, HostelIncidentReport, HostelIncidentStatus } from "@/types/hostel";

const ROLE_DISPLAY: Record<string, string> = {
  ADMINISTRATION: "Administration",
  DEPUTY_CHIEF_WARDEN: "Dy. Chief Warden",
  PRINCIPAL: "Principal",
  VICE_PRINCIPAL: "Vice Principal",
  HOSTEL: "Hostel AO",
  SUPER_ADMIN: "Super Admin",
};

function roleLabel(role?: string | null): string {
  if (!role) return "";
  return ROLE_DISPLAY[role] ?? role;
}

function formatIstDateTime(ms?: number | null): string {
  if (!ms) return "";
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function entriesForIncident(r: HostelIncidentReport): HostelIncidentActionEntry[] {
  if (Array.isArray(r.actionHistory) && r.actionHistory.length > 0) return r.actionHistory;
  if (!r.actionTaken) return [];
  return [
    {
      atMs: r.updatedAtMs || r.createdAtMs,
      byUid: r.recordedByUid,
      byName: r.recordedByName,
      byRole: "DEPUTY_CHIEF_WARDEN",
      actionTaken: r.actionTaken,
      status: r.status,
    },
  ];
}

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
  onRespond,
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
  onRespond?: (id: string, payload: { actionTaken: string; status: HostelIncidentStatus }) => Promise<void>;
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
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [respondTarget, setRespondTarget] = useState<HostelIncidentReport | null>(null);

  const nonDateFiltered = useMemo(() => {
    const text = q.trim().toLowerCase();
    return incidents.filter((r) => {
      if (collegeId !== "ALL" && r.collegeId !== collegeId) return false;
      if (blockId !== "ALL" && r.blockId !== blockId && !(r.blockIds ?? []).includes(blockId)) return false;
      if (status !== "ALL" && r.status !== status) return false;
      if (text) {
        const stuText = studentsOfIncident(r)
          .map((s) => `${s.studentName} ${s.regdNo} ${s.roomNo} ${s.blockName}`)
          .join(" ");
        const historyText = entriesForIncident(r).map((e) => `${e.actionTaken} ${e.byName}`).join(" ");
        const hay = `${stuText} ${r.collegeName} ${r.otherPersons ?? ""} ${r.whatHappened} ${r.actionTaken} ${historyText} ${r.category ?? ""}`.toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
  }, [incidents, collegeId, blockId, status, q]);

  const filtered = useMemo(
    () => (date ? nonDateFiltered.filter((r) => r.date === date) : nonDateFiltered),
    [nonDateFiltered, date],
  );

  const handleDownloadRange = useCallback(async (range: { fromDate: string; toDate: string }) => {
    const { fromDate, toDate } = range;
    const target = nonDateFiltered.filter((r) => (!fromDate || r.date >= fromDate) && (!toDate || r.date <= toDate));
    if (target.length === 0) return;
    setDownloading(true);
    try {
      await downloadHostelIncidentReportPdf({
        incidents: target,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      });
      setDownloadOpen(false);
    } catch (e) {
      toast({
        title: e instanceof Error ? e.message : "Unable to generate PDF report.",
        variant: "destructive",
      });
    } finally {
      setDownloading(false);
    }
  }, [nonDateFiltered]);

  useEffect(() => {
    if (!downloadTriggerRef) return;
    downloadTriggerRef.current = () => {
      setDownloadOpen(true);
    };
    return () => {
      downloadTriggerRef.current = null;
    };
  }, [downloadTriggerRef]);

  useEffect(() => {
    onExportStateChange?.({ count: nonDateFiltered.length, downloading });
  }, [nonDateFiltered.length, downloading, onExportStateChange]);

  return (
    <div className="space-y-5 min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-4 min-w-0">
        <div className="flex flex-wrap items-end gap-3 flex-1 min-w-0">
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

          <div className="space-y-1.5 flex-1 min-w-[180px] sm:max-w-sm">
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
                disabled={nonDateFiltered.length === 0 || downloading}
                onClick={() => setDownloadOpen(true)}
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

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onRespond && r.status === "OPEN" && (
                    <Button size="sm" onClick={() => setRespondTarget(r)}>
                      Add Action / Resolve
                    </Button>
                  )}
                  {onEdit && (
                    <Button size="sm" variant="outline" onClick={() => onEdit(r)}>Update</Button>
                  )}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 border-t pt-2.5 text-sm">
                <div>
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">What Happened</p>
                  <p className="mt-0.5 whitespace-pre-wrap">{r.whatHappened}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Action Taken</p>
                  {(() => {
                    const history = entriesForIncident(r);
                    if (history.length === 0) {
                      return <p className="mt-0.5 italic text-muted-foreground">Pending action</p>;
                    }
                    return (
                      <div className="mt-1 space-y-2">
                        {history.map((entry, idx) => (
                          <div key={`${entry.atMs}-${idx}`} className={idx > 0 ? "border-t border-dashed pt-1.5" : ""}>
                            <p className="whitespace-pre-wrap">{entry.actionTaken}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {entry.byName}
                              {entry.byRole ? ` (${roleLabel(entry.byRole)})` : ""}
                              {entry.atMs ? ` · ${formatIstDateTime(entry.atMs)}` : ""}
                              {entry.status === "RESOLVED" ? " · Resolved" : ""}
                            </p>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>Recorded by {r.recordedByName}</span>
                {r.status === "RESOLVED" && r.resolvedByName && (
                  <span>
                    Resolved by {r.resolvedByName}
                    {r.resolvedByRole ? ` (${roleLabel(r.resolvedByRole)})` : ""}
                    {r.resolvedAtMs ? ` · ${formatIstDateTime(r.resolvedAtMs)}` : ""}
                  </span>
                )}
              </div>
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

      {downloadOpen && (
        <DownloadReportRangeDialog
          initialDate={date}
          incidents={nonDateFiltered}
          busy={downloading}
          onClose={() => !downloading && setDownloadOpen(false)}
          onDownload={handleDownloadRange}
        />
      )}

      {respondTarget && onRespond && (
        <RespondIncidentDialog
          incident={respondTarget}
          onClose={() => setRespondTarget(null)}
          onSubmit={async (payload) => {
            await onRespond(respondTarget.id, payload);
            setRespondTarget(null);
          }}
        />
      )}
    </div>
  );
}

function DownloadReportRangeDialog({
  initialDate,
  incidents,
  busy,
  onClose,
  onDownload,
}: {
  initialDate: string;
  incidents: HostelIncidentReport[];
  busy: boolean;
  onClose: () => void;
  onDownload: (range: { fromDate: string; toDate: string }) => Promise<void>;
}) {
  const today = useMemo(() => istDateKey(), []);
  const monthStart = `${today.slice(0, 7)}-01`;
  const [fromDate, setFromDate] = useState(initialDate);
  const [toDate, setToDate] = useState(initialDate);

  const invalidRange = Boolean(fromDate && toDate && fromDate > toDate);
  const matchCount = useMemo(() => {
    if (invalidRange) return 0;
    return incidents.filter((r) => (!fromDate || r.date >= fromDate) && (!toDate || r.date <= toDate)).length;
  }, [incidents, fromDate, toDate, invalidRange]);

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Download Incident Report</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Select a date range to export incident reports as PDF, or leave dates empty to download all matching reports.
          </p>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant={!fromDate && !toDate ? "default" : "outline"}
              onClick={() => { setFromDate(""); setToDate(""); }}
            >
              All Dates
            </Button>
            <Button
              type="button"
              size="sm"
              variant={fromDate === today && toDate === today ? "default" : "outline"}
              onClick={() => { setFromDate(today); setToDate(today); }}
            >
              Today
            </Button>
            <Button
              type="button"
              size="sm"
              variant={fromDate === monthStart && toDate === today ? "default" : "outline"}
              onClick={() => { setFromDate(monthStart); setToDate(today); }}
            >
              This Month
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="download-from-date" className="text-xs">From Date</Label>
                {fromDate && (
                  <button
                    type="button"
                    onClick={() => setFromDate("")}
                    className="text-[11px] font-medium text-primary hover:underline"
                  >
                    Clear
                  </button>
                )}
              </div>
              <Input
                id="download-from-date"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="download-to-date" className="text-xs">To Date</Label>
                {toDate && (
                  <button
                    type="button"
                    onClick={() => setToDate("")}
                    className="text-[11px] font-medium text-primary hover:underline"
                  >
                    Clear
                  </button>
                )}
              </div>
              <Input
                id="download-to-date"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
          </div>

          {invalidRange ? (
            <p className="text-xs font-medium text-destructive">
              From Date cannot be after To Date.
            </p>
          ) : (
            <p className={`text-xs ${matchCount === 0 ? "text-destructive font-medium" : "text-muted-foreground"}`}>
              {matchCount === 0
                ? "No incident reports found in the selected date range."
                : `${matchCount} incident ${matchCount === 1 ? "report" : "reports"} will be included in the PDF.`}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy || invalidRange || matchCount === 0}
              onClick={() => { void onDownload({ fromDate, toDate }); }}
            >
              <Download className="h-4 w-4 mr-1.5" />
              {busy ? "Downloading..." : "Download PDF"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RespondIncidentDialog({
  incident,
  onClose,
  onSubmit,
}: {
  incident: HostelIncidentReport;
  onClose: () => void;
  onSubmit: (payload: { actionTaken: string; status: HostelIncidentStatus }) => Promise<void>;
}) {
  const [nextStatus, setNextStatus] = useState<HostelIncidentStatus>("RESOLVED");
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false);
  const students = studentsOfIncident(incident);
  const prior = entriesForIncident(incident);

  async function submit() {
    const clean = remark.trim();
    if (!clean) {
      toast({ title: "Enter the action taken or follow-up remarks.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      await onSubmit({ actionTaken: clean, status: nextStatus });
      toast({
        title: nextStatus === "RESOLVED" ? "Incident marked as resolved." : "Follow-up remarks saved.",
      });
    } catch (e) {
      toast({
        title: e instanceof Error ? e.message : "Unable to update incident report.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Act on Open Incident</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="rounded-lg border bg-muted/30 p-3 space-y-1.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-muted-foreground">
                {incident.date}{incident.time ? ` · ${incident.time}` : ""}
              </span>
              {incident.collegeName && <Badge variant="outline">{incident.collegeName}</Badge>}
              {incident.category && <Badge variant="outline">{incident.category}</Badge>}
              <Badge variant="destructive">{incident.status}</Badge>
            </div>
            <p className="font-medium text-foreground">
              {students.map((s) => `${s.studentName}${s.regdNo ? ` (${s.regdNo})` : ""}`).join(", ")}
            </p>
            <p className="text-muted-foreground whitespace-pre-wrap">
              <span className="font-semibold text-foreground">What Happened:</span> {incident.whatHappened}
            </p>
            {prior.length > 0 && (
              <div className="pt-1 border-t border-dashed space-y-1">
                <span className="font-semibold text-foreground block">Previous Action / Remarks:</span>
                {prior.map((p, i) => (
                  <p key={`${p.atMs}-${i}`} className="text-muted-foreground whitespace-pre-wrap">
                    • {p.actionTaken} — <span className="italic">{p.byName} ({roleLabel(p.byRole)})</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Action Decision</Label>
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant={nextStatus === "RESOLVED" ? "default" : "outline"}
                onClick={() => setNextStatus("RESOLVED")}
              >
                Resolve Incident
              </Button>
              <Button
                type="button"
                variant={nextStatus === "OPEN" ? "default" : "outline"}
                onClick={() => setNextStatus("OPEN")}
              >
                Add Follow-up (Keep Open)
              </Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="respond-action-taken" className="text-xs">
              {nextStatus === "RESOLVED" ? "Action Taken / Resolution Details *" : "Follow-up Remarks *"}
            </Label>
            <Textarea
              id="respond-action-taken"
              rows={3}
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder={
                nextStatus === "RESOLVED"
                  ? "Describe the action taken, parent/student counselling, and final resolution."
                  : "Enter enquiry update or follow-up steps taken so far."
              }
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" disabled={busy || !remark.trim()} onClick={submit}>
              {busy ? "Saving..." : nextStatus === "RESOLVED" ? "Save & Mark Resolved" : "Save Follow-up"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
