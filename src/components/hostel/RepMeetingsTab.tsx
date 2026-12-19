"use client";

import { useMemo, useState } from "react";
import { CalendarDays, CheckCircle2, Clock, Eye, FileText, MapPin, Pencil, Plus, Share2, Trash2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { hasMeetingStarted, isPastMeetingDateTime } from "@/lib/hostel/rules";
import { api } from "@/lib/theatre/client";
import type { BlockSummary } from "@/lib/hostel/server";
import type { HostelRep, HostelRepMeeting } from "@/types/hostel";
import type { HostelMode } from "./HostelConsole";

const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request.", variant: "destructive" });

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtMeetingDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const mon = MONTHS[Number(m[2]) - 1];
  return mon ? `${m[3]} ${mon} ${m[1]}` : `${m[3]}-${m[2]}-${m[1]}`;
}

function fmtMeetingTime(t: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) return t;
  const h = Number(m[1]);
  const suffix = h >= 12 ? "PM" : "AM";
  const hr12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(hr12).padStart(2, "0")}:${m[2]} ${suffix}`;
}

function defaultScheduleSlot(): { date: string; time: string } {
  const today = istDateKey();
  const nowHm = istTimeHHMM();
  if (nowHm < "18:00") return { date: today, time: "18:00" };
  const [h, m] = nowHm.split(":").map(Number);
  if (h < 22) {
    const nextH = m >= 30 ? h + 2 : h + 1;
    if (nextH <= 22) return { date: today, time: `${String(nextH).padStart(2, "0")}:00` };
  }
  const tomorrow = istDateKey(new Date(Date.now() + 24 * 60 * 60 * 1000));
  return { date: tomorrow, time: "10:00" };
}

export function RepMeetingsTab({ mode, blocks }: { mode: HostelMode; blocks: BlockSummary[] }) {
  const qc = useQueryClient();
  const canManage = mode === "dcw" || mode === "warden";
  const [blockFilter, setBlockFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "UPCOMING" | "PENDING" | "SHARED">("ALL");
  const [search, setSearch] = useState("");
  const [detailsTarget, setDetailsTarget] = useState<HostelRepMeeting | null>(null);
  const [notesTarget, setNotesTarget] = useState<HostelRepMeeting | null>(null);
  const [formTarget, setFormTarget] = useState<{ open: boolean; edit?: HostelRepMeeting }>({ open: false });
  const [minutesTarget, setMinutesTarget] = useState<HostelRepMeeting | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<HostelRepMeeting | null>(null);
  const [deleting, setDeleting] = useState(false);

  const q = useQuery({
    queryKey: ["hostel", "rep-meetings"],
    refetchOnMount: "always",
    queryFn: () => api<{ meetings: HostelRepMeeting[] }>("/api/hostel/rep-meetings"),
  });

  const repsQ = useQuery({
    queryKey: ["hostel", "reps"],
    enabled: canManage,
    queryFn: () => api<{ reps: HostelRep[] }>("/api/hostel/reps"),
  });

  const meetings = useMemo(() => q.data?.meetings ?? [], [q.data]);
  const reps = useMemo(() => repsQ.data?.reps ?? [], [repsQ.data]);

  const stats = useMemo(() => {
    const sharedList = meetings.filter((m) => m.sharedWithAdmin);
    let upcoming = 0;
    let pending = 0;
    for (const m of meetings) {
      if (m.sharedWithAdmin) continue;
      if (hasMeetingStarted(m.date, m.time)) pending++;
      else upcoming++;
    }
    const blocksCovered = new Set(
      meetings.flatMap((m) => (m.blockId ? [m.blockId] : m.invitedReps.map((r) => r.blockId))).filter(Boolean),
    ).size;
    const invitedTotal = sharedList.reduce((n, m) => n + m.invitedReps.length, 0);
    const attendedTotal = sharedList.reduce((n, m) => n + m.invitedReps.filter((r) => r.attended).length, 0);
    return {
      total: meetings.length,
      upcoming,
      pending,
      shared: sharedList.length,
      blocksCovered,
      invitedTotal,
      attendedTotal,
    };
  }, [meetings]);

  const filtered = useMemo(() => {
    const text = search.trim().toLowerCase();
    return meetings.filter((m) => {
      if (blockFilter !== "ALL") {
        const matchesBlock = m.blockId === blockFilter || (m.blockId === "" && m.invitedReps.some((r) => r.blockId === blockFilter));
        if (!matchesBlock) return false;
      }
      if (statusFilter !== "ALL") {
        const started = hasMeetingStarted(m.date, m.time);
        if (statusFilter === "SHARED" && !m.sharedWithAdmin) return false;
        if (statusFilter === "UPCOMING" && (m.sharedWithAdmin || started)) return false;
        if (statusFilter === "PENDING" && (m.sharedWithAdmin || !started)) return false;
      }
      if (text) {
        const hay = `${m.title} ${m.venue} ${m.agenda ?? ""} ${m.meetingNotes ?? ""} ${m.blockName} ${m.createdByName}`.toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
  }, [meetings, blockFilter, statusFilter, search]);

  const reload = () => {
    void qc.invalidateQueries({ queryKey: ["hostel", "rep-meetings"] });
    void qc.invalidateQueries({ queryKey: ["hostel", "overview"] });
  };

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api(`/api/hostel/rep-meetings/${deleteTarget.id}`, "DELETE");
      toast({ title: "HR meeting removed." });
      setDeleteTarget(null);
      reload();
    } catch (e) {
      fail(e);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <CalendarDays className="h-3.5 w-3.5" /> Total Meetings
          </p>
          <p className="text-xl font-semibold">{stats.total}</p>
          <p className="text-[11px] text-muted-foreground">
            {canManage
              ? `${reps.length} active HR${reps.length === 1 ? "" : "s"} in scope`
              : `${stats.blocksCovered} of ${blocks.length} block${blocks.length === 1 ? "" : "s"}`}
          </p>
        </div>
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" /> Upcoming
          </p>
          <p className="text-xl font-semibold">{stats.upcoming}</p>
          <p className="text-[11px] text-muted-foreground">Scheduled ahead</p>
        </div>
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5" /> Pending Notes / Share
          </p>
          <p className="text-xl font-semibold">{stats.pending}</p>
          <p className="text-[11px] text-muted-foreground">Awaiting final report</p>
        </div>
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Share2 className="h-3.5 w-3.5" /> Shared Reports
          </p>
          <p className="text-xl font-semibold">{stats.shared}</p>
          <p className="text-[11px] text-muted-foreground">
            {stats.invitedTotal > 0 ? `${stats.attendedTotal}/${stats.invitedTotal} HRs attended` : "Shared with Administration"}
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3 flex-1 min-w-0">
          <div className="space-y-1.5">
            <Label htmlFor="rep-meeting-block" className="text-xs text-muted-foreground">Hostel Block</Label>
            <Select value={blockFilter} onValueChange={setBlockFilter}>
              <SelectTrigger id="rep-meeting-block" className="h-9 w-full sm:w-48 bg-background">
                <SelectValue placeholder="All Hostels" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Hostel Blocks</SelectItem>
                {blocks.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rep-meeting-status" className="text-xs text-muted-foreground">Status</Label>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
              <SelectTrigger id="rep-meeting-status" className="h-9 w-full sm:w-44 bg-background">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Meetings</SelectItem>
                <SelectItem value="UPCOMING">Upcoming</SelectItem>
                <SelectItem value="PENDING">Pending Notes / Share</SelectItem>
                <SelectItem value="SHARED">Shared Reports</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 flex-1 min-w-[200px] sm:max-w-xs">
            <Label htmlFor="rep-meeting-search" className="text-xs text-muted-foreground">Search</Label>
            <Input
              id="rep-meeting-search"
              className="h-9 bg-background"
              placeholder="Search title, place, purpose..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {!canManage && (
            <Badge variant="outline" className="h-9 px-3">View Only (Scheduled &amp; Shared by Wardens &amp; DCW)</Badge>
          )}
        </div>

        {canManage && (
          <Button onClick={() => setFormTarget({ open: true })} disabled={!blocks.length}>
            <Plus className="h-4 w-4 mr-1.5" />
            Schedule HR Meeting
          </Button>
        )}
      </div>

      {q.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{q.error instanceof Error ? q.error.message : "Unable to load HR meetings."}</span>
          <Button size="sm" variant="outline" onClick={reload}>Retry</Button>
        </div>
      )}

      {/* Compact Meeting Cards */}
      <div className="space-y-3">
        {filtered.map((m) => {
          const attended = m.invitedReps.filter((r) => r.attended);
          const started = hasMeetingStarted(m.date, m.time);
          const canEditThis = canManage && !(mode === "warden" && m.blockId === "");
          const canPostponeOrDelete = canEditThis && !started && !m.sharedWithAdmin;
          const canRecordAttendance = canEditThis && started && !m.sharedWithAdmin;

          const statusBadge = m.sharedWithAdmin ? (
            <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 gap-1">
              <Share2 className="h-3 w-3" /> Shared with Administration
            </Badge>
          ) : !started ? (
            <Badge variant="secondary">Upcoming</Badge>
          ) : m.meetingNotes ? (
            <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">
              Notes Draft (Not Shared Yet)
            </Badge>
          ) : (
            <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">
              Pending Attendance &amp; Notes
            </Badge>
          );

          return (
            <div key={m.id} className="rounded-xl border bg-card p-4 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{m.blockName || "All Hostel Blocks"}</Badge>
                    {statusBadge}
                    {mode === "warden" && m.blockId === "" && (
                      <Badge variant="outline" className="text-xs">Scheduled by DCW (All Blocks)</Badge>
                    )}
                  </div>
                  <p className="font-semibold text-base">{m.title}</p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> {fmtMeetingDate(m.date)}</span>
                    <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> {fmtMeetingTime(m.time)}</span>
                    <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {m.venue}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => setDetailsTarget(m)}>
                    <Eye className="h-3.5 w-3.5 mr-1.5" />
                    Details
                  </Button>
                  {m.meetingNotes && (
                    <Button size="sm" variant="outline" onClick={() => setNotesTarget(m)}>
                      <FileText className="h-3.5 w-3.5 mr-1.5" />
                      Notes
                    </Button>
                  )}
                  {canRecordAttendance && (
                    <Button size="sm" onClick={() => setMinutesTarget(m)}>
                      Attendance &amp; Notes
                    </Button>
                  )}
                  {canPostponeOrDelete && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setFormTarget({ open: true, edit: m })}
                        aria-label={`Postpone or edit ${m.title}`}
                      >
                        <Pencil className="h-3.5 w-3.5 mr-1" />
                        Postpone / Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        onClick={() => setDeleteTarget(m)}
                        aria-label={`Delete ${m.title}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {m.agenda && (
                <p className="text-xs text-muted-foreground line-clamp-2">
                  <strong className="text-foreground">Regarding:</strong> {m.agenda}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-[11px] text-muted-foreground">
                <span>Scheduled by {m.createdByName}</span>
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    {m.sharedWithAdmin || m.meetingNotes
                      ? `Attendance: ${attended.length}/${m.invitedReps.length} HRs`
                      : `Invited: ${m.invitedReps.length} HR${m.invitedReps.length === 1 ? "" : "s"}`}
                  </span>
                  {m.sharedWithAdmin && m.sharedByName && <span>· Shared by {m.sharedByName}</span>}
                </div>
              </div>
            </div>
          );
        })}

        {!filtered.length && !q.isError && (
          <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            {q.isLoading
              ? "Loading HR meetings..."
              : meetings.length > 0
                ? "No HR meetings match the selected filters."
                : canManage
                  ? "No HR meetings scheduled yet. Click Schedule HR Meeting to notify hostel representatives."
                  : "No HR meetings scheduled yet."}
          </div>
        )}
      </div>

      {detailsTarget && (
        <MeetingDetailsDialog
          meeting={detailsTarget}
          canRecord={canManage && !(mode === "warden" && detailsTarget.blockId === "") && hasMeetingStarted(detailsTarget.date, detailsTarget.time) && !detailsTarget.sharedWithAdmin}
          onClose={() => setDetailsTarget(null)}
          onOpenNotes={() => setNotesTarget(detailsTarget)}
          onOpenMinutes={() => {
            const target = detailsTarget;
            setDetailsTarget(null);
            setMinutesTarget(target);
          }}
        />
      )}

      {notesTarget && (
        <MeetingNotesDialog
          meeting={notesTarget}
          onClose={() => setNotesTarget(null)}
        />
      )}

      {formTarget.open && canManage && (
        <MeetingFormDialog
          mode={mode}
          blocks={blocks}
          reps={reps}
          edit={formTarget.edit}
          onClose={() => setFormTarget({ open: false })}
          onSaved={() => { setFormTarget({ open: false }); reload(); }}
        />
      )}

      {minutesTarget && canManage && (
        <MeetingMinutesDialog
          meeting={minutesTarget}
          onClose={() => setMinutesTarget(null)}
          onSaved={() => { setMinutesTarget(null); reload(); }}
        />
      )}

      {deleteTarget && canManage && (
        <Dialog open onOpenChange={(o) => !o && !deleting && setDeleteTarget(null)}>
          <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md">
            <DialogHeader><DialogTitle>Delete HR Meeting</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Remove <strong className="text-foreground">{deleteTarget.title}</strong> ({fmtMeetingDate(deleteTarget.date)} · {fmtMeetingTime(deleteTarget.time)})? This cannot be undone.
              </p>
              <div className="flex justify-end gap-2">
                <Button variant="outline" disabled={deleting} onClick={() => setDeleteTarget(null)}>Cancel</Button>
                <Button variant="destructive" disabled={deleting} onClick={confirmDelete}>
                  {deleting ? "Deleting..." : "Delete Meeting"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function MeetingDetailsDialog({
  meeting: m,
  canRecord,
  onClose,
  onOpenNotes,
  onOpenMinutes,
}: {
  meeting: HostelRepMeeting;
  canRecord: boolean;
  onClose: () => void;
  onOpenNotes: () => void;
  onOpenMinutes: () => void;
}) {
  const attendedCount = m.invitedReps.filter((r) => r.attended).length;
  const started = hasMeetingStarted(m.date, m.time);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-6">{m.title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{m.blockName || "All Hostel Blocks"}</Badge>
            {m.sharedWithAdmin ? (
              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 gap-1">
                <Share2 className="h-3 w-3" /> Shared with Administration
              </Badge>
            ) : !started ? (
              <Badge variant="secondary">Upcoming</Badge>
            ) : (
              <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">
                {m.meetingNotes ? "Notes Draft (Not Shared)" : "Pending Attendance & Notes"}
              </Badge>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-xl border bg-muted/20 p-3 text-xs">
            <div>
              <p className="text-muted-foreground">Date</p>
              <p className="font-semibold text-sm mt-0.5">{fmtMeetingDate(m.date)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Time</p>
              <p className="font-semibold text-sm mt-0.5">{fmtMeetingTime(m.time)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Place / Venue</p>
              <p className="font-semibold text-sm mt-0.5">{m.venue}</p>
            </div>
          </div>

          {m.agenda && (
            <div className="rounded-xl border bg-muted/20 p-3 space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Regarding / Purpose</p>
              <p className="text-sm whitespace-pre-wrap">{m.agenda}</p>
            </div>
          )}

          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              HR Attendance ({attendedCount}/{m.invitedReps.length})
            </p>
            <div className="divide-y rounded-xl border max-h-52 overflow-y-auto">
              {m.invitedReps.map((r) => (
                <div key={r.repId} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <span className="font-medium">{r.name}</span>{" "}
                    {r.regdNo && <span className="text-xs text-muted-foreground">({r.regdNo})</span>}
                    <span className="block text-[11px] text-muted-foreground">{r.blockName}</span>
                  </div>
                  {r.attended ? (
                    <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 gap-1 shrink-0">
                      <CheckCircle2 className="h-3 w-3" /> Attended
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-muted-foreground shrink-0">
                      {m.sharedWithAdmin || m.meetingNotes ? "Not Attended" : "Invited"}
                    </Badge>
                  )}
                </div>
              ))}
              {!m.invitedReps.length && (
                <p className="p-3 text-xs text-muted-foreground">No representatives recorded.</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground border-t pt-3">
            <div className="space-y-0.5">
              <p>Scheduled by {m.createdByName}</p>
              {m.sharedWithAdmin && m.sharedByName && <p>Shared with Administration by {m.sharedByName}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {m.meetingNotes && (
                <Button size="sm" variant="outline" onClick={onOpenNotes}>
                  <FileText className="h-3.5 w-3.5 mr-1.5" />
                  Notes
                </Button>
              )}
              {canRecord && (
                <Button size="sm" onClick={onOpenMinutes}>
                  Attendance &amp; Notes
                </Button>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function MeetingNotesDialog({
  meeting: m,
  onClose,
}: {
  meeting: HostelRepMeeting;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-6">Meeting Notes — {m.title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{m.blockName || "All Hostel Blocks"}</Badge>
            {m.sharedWithAdmin ? (
              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 gap-1">
                <Share2 className="h-3 w-3" /> Shared with Administration
              </Badge>
            ) : (
              <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">
                Draft Notes
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground rounded-lg border bg-muted/20 px-3 py-2">
            <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> {fmtMeetingDate(m.date)}</span>
            <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> {fmtMeetingTime(m.time)}</span>
            <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {m.venue}</span>
          </div>

          <div className="rounded-xl border bg-muted/20 p-3.5 space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Shared Meeting Notes</p>
            <p className="text-sm whitespace-pre-wrap leading-relaxed">{m.meetingNotes}</p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>Scheduled by {m.createdByName}</span>
            {m.sharedWithAdmin && m.sharedByName && <span>Shared by {m.sharedByName}</span>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function MeetingFormDialog({
  mode, blocks, reps, edit, onClose, onSaved,
}: {
  mode: HostelMode;
  blocks: BlockSummary[];
  reps: HostelRep[];
  edit?: HostelRepMeeting;
  onClose: () => void;
  onSaved: () => void;
}) {
  const initialSlot = useMemo(() => defaultScheduleSlot(), []);
  const todayIst = istDateKey();
  const nowTimeIst = istTimeHHMM();
  const [title, setTitle] = useState(edit?.title ?? "");
  const [date, setDate] = useState(edit?.date ?? initialSlot.date);
  const [time, setTime] = useState(edit?.time ?? initialSlot.time);
  const [venue, setVenue] = useState(edit?.venue ?? "");
  const [blockId, setBlockId] = useState(() => {
    if (edit) return edit.blockId;
    return mode === "warden" ? (blocks[0]?.id ?? "") : "";
  });
  const [purpose, setPurpose] = useState(edit?.agenda ?? "");
  const [busy, setBusy] = useState(false);

  const targetReps = useMemo(
    () => (blockId ? reps.filter((r) => r.blockId === blockId) : reps),
    [reps, blockId],
  );

  const isPastChoice = isPastMeetingDateTime(date, time);

  async function submit() {
    if (isPastMeetingDateTime(date, time)) {
      toast({ title: "Select a current or future date and time in IST.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      if (edit) {
        await api(`/api/hostel/rep-meetings/${edit.id}`, "PATCH", {
          editType: "details",
          title,
          date,
          time,
          venue,
          blockId,
          purpose,
        });
        toast({ title: "HR meeting updated and representatives notified." });
      } else {
        await api("/api/hostel/rep-meetings", "POST", { title, date, time, venue, blockId, purpose });
        toast({ title: "HR meeting scheduled and representatives notified." });
      }
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{edit ? "Postpone / Edit HR Meeting" : "Schedule HR Meeting"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3.5">
          {edit && (
            <p className="text-xs text-muted-foreground">
              Postponing updates the meeting schedule and notifies invited Hostel Representatives.
            </p>
          )}
          <div className="space-y-1.5">
            <Label className="text-xs">Meeting Title *</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Monthly Hostel Representatives Meeting" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Date *</Label>
              <Input type="date" min={todayIst} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Time *</Label>
              <Input
                type="time"
                min={date === todayIst ? nowTimeIst : undefined}
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
            </div>
          </div>

          {isPastChoice && (
            <p className="text-xs text-destructive">
              Selected date and time is in the past. Pick a current or future time.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Place / Venue *</Label>
              <Input value={venue} onChange={(e) => setVenue(e.target.value)} placeholder="e.g. Block A Common Hall" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Hostel Block *</Label>
              <Select value={blockId || "__ALL__"} onValueChange={(v) => setBlockId(v === "__ALL__" ? "" : v)}>
                <SelectTrigger className="h-9 bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {mode === "dcw" && <SelectItem value="__ALL__">All Hostel Blocks</SelectItem>}
                  {blocks.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Regarding / Purpose *</Label>
            <Textarea
              rows={3}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="Write the description, topics, or purpose of the meeting."
            />
          </div>

          {reps.length > 0 || targetReps.length === 0 ? (
            <div className={`rounded-lg border px-3 py-2 text-xs ${targetReps.length === 0 ? "border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-400" : "bg-muted/30 text-muted-foreground"}`}>
              {targetReps.length === 0 ? (
                <span>No Hostel Representatives are appointed in this selection yet. Appoint at least one HR first.</span>
              ) : (
                <span>
                  <strong className="text-foreground">{targetReps.length} Hostel Representative{targetReps.length === 1 ? "" : "s"}</strong> will be notified:{" "}
                  {targetReps.slice(0, 4).map((r) => r.name).join(", ")}
                  {targetReps.length > 4 ? ` +${targetReps.length - 4} more` : ""}
                </span>
              )}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy || targetReps.length === 0 || isPastChoice}>
              {busy ? (edit ? "Saving..." : "Scheduling...") : (edit ? "Save / Postpone" : "Schedule & Notify HRs")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function MeetingMinutesDialog({
  meeting, onClose, onSaved,
}: {
  meeting: HostelRepMeeting;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [attendedIds, setAttendedIds] = useState<string[]>(() =>
    meeting.invitedReps.filter((r) => r.attended).map((r) => r.repId),
  );
  const [notes, setNotes] = useState(meeting.meetingNotes ?? "");
  const [busy, setBusy] = useState(false);

  const toggleRep = (repId: string, checked: boolean) => {
    setAttendedIds((prev) => (checked ? Array.from(new Set([...prev, repId])) : prev.filter((id) => id !== repId)));
  };

  async function save(shareWithAdmin: boolean) {
    setBusy(true);
    try {
      await api(`/api/hostel/rep-meetings/${meeting.id}`, "PATCH", {
        attendedRepIds: attendedIds,
        meetingNotes: notes,
        shareWithAdmin,
      });
      toast({
        title: shareWithAdmin
          ? "Attendance & notes saved and shared with Administration."
          : "Attendance & notes saved.",
      });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>HR Attendance &amp; Meeting Notes</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="rounded-lg border bg-muted/30 p-3 text-xs space-y-1">
            <p className="font-semibold text-sm">{meeting.title}</p>
            <p className="text-muted-foreground">
              {fmtMeetingDate(meeting.date)} · {fmtMeetingTime(meeting.time)} · {meeting.venue}
            </p>
            {meeting.agenda && (
              <p className="text-muted-foreground">
                <strong className="text-foreground">Regarding:</strong> {meeting.agenda}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs">Attended Hostel Representatives ({attendedIds.length}/{meeting.invitedReps.length})</Label>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setAttendedIds(meeting.invitedReps.map((r) => r.repId))}
                  className="font-medium text-primary hover:underline"
                >
                  Mark All
                </button>
                <button
                  type="button"
                  onClick={() => setAttendedIds([])}
                  className="text-muted-foreground hover:underline"
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="space-y-2 rounded-lg border p-3 max-h-48 overflow-y-auto">
              {meeting.invitedReps.map((r) => (
                <label key={r.repId} className="flex items-center justify-between gap-2 text-sm cursor-pointer">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      checked={attendedIds.includes(r.repId)}
                      onCheckedChange={(c) => toggleRep(r.repId, Boolean(c))}
                    />
                    <span className="font-medium">{r.name}</span>
                    <span className="text-xs text-muted-foreground">{r.regdNo}</span>
                  </div>
                  <Badge variant="outline">{r.blockName}</Badge>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Meeting Notes / Key Points *</Label>
            <Textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Write the points discussed and decisions taken." />
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button variant="outline" disabled={busy} onClick={() => save(false)}>Save Draft</Button>
            <Button disabled={busy || !notes.trim()} onClick={() => save(true)}>
              <Share2 className="h-4 w-4 mr-1.5" />
              {busy ? "Sharing..." : "Share with Administration"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
