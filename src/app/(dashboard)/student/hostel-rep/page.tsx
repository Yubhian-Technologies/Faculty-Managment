"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  MapPin,
  Phone,
  Plus,
  Users,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/shared/PageHeader";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { hasMeetingStarted } from "@/lib/hostel/rules";
import { api } from "@/lib/theatre/client";
import type { HostelIssueReport, HostelRepMeeting } from "@/types/hostel";

type BlockInfo = {
  id: string;
  name: string;
  code: string;
  gender: string;
  area: string;
  floors: number;
  rooms: number;
  totalBeds: number;
  occupiedBeds: number;
};

type ResidentRow = {
  studentId: string;
  name: string;
  regdNo: string;
  collegeName: string;
  department: string;
  course: string;
  year: number | null;
  room: string;
  floor: number;
  bedNo: number;
  ac: boolean;
  isRep: boolean;
};

type Contacts = {
  wardens: { uid: string; name: string; mobile: string; email: string }[];
  caretakers: { id: string; name: string; role: string; mobile: string }[];
  reps: { id: string; name: string; regdNo: string }[];
};

type Res = {
  isRep: boolean;
  repId?: string;
  block?: string;
  myRoom?: string;
  blockInfo?: BlockInfo | null;
  contacts?: Contacts;
  students?: ResidentRow[];
  meetings?: HostelRepMeeting[];
  blockIssues?: HostelIssueReport[];
};

const ISSUE_CATEGORIES = ["Electrical", "Plumbing", "Cleaning", "Wi-Fi / Internet", "Furniture", "Water / Mess", "Safety", "Other"];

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

function fmtDateTime(ms: number): string {
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function HostelRepPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"residents" | "meetings" | "issues">("residents");
  const [floorFilter, setFloorFilter] = useState("ALL");
  const [acFilter, setAcFilter] = useState("ALL");
  const [q, setQ] = useState("");
  const [issueOpen, setIssueOpen] = useState(false);
  const [detailsMeeting, setDetailsMeeting] = useState<HostelRepMeeting | null>(null);
  const [notesMeeting, setNotesMeeting] = useState<HostelRepMeeting | null>(null);

  const qRes = useQuery({
    queryKey: ["hostel-rep"],
    refetchOnMount: "always",
    queryFn: () => api<Res>("/api/college/student/me/hostel-rep"),
  });

  const students = useMemo(() => qRes.data?.students ?? [], [qRes.data]);
  const meetings = useMemo(() => qRes.data?.meetings ?? [], [qRes.data]);
  const blockIssues = useMemo(() => qRes.data?.blockIssues ?? [], [qRes.data]);
  const blockInfo = qRes.data?.blockInfo;
  const contacts = qRes.data?.contacts;

  const upcomingMeetings = useMemo(
    () =>
      meetings
        .filter((m) => !m.sharedWithAdmin && !m.meetingNotes && !hasMeetingStarted(m.date, m.time))
        .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time)),
    [meetings],
  );
  const pastMeetings = useMemo(
    () => meetings.filter((m) => m.sharedWithAdmin || Boolean(m.meetingNotes) || hasMeetingStarted(m.date, m.time)),
    [meetings],
  );
  const pendingIssues = useMemo(
    () => blockIssues.filter((i) => i.status === "PENDING").length,
    [blockIssues],
  );

  const floors = useMemo(
    () => Array.from(new Set(students.map((s) => s.floor))).sort((a, b) => a - b),
    [students],
  );

  const filteredStudents = useMemo(() => {
    const text = q.trim().toLowerCase();
    return students.filter((s) => {
      if (floorFilter !== "ALL" && String(s.floor) !== floorFilter) return false;
      if (acFilter === "AC" && !s.ac) return false;
      if (acFilter === "NON_AC" && s.ac) return false;
      if (text) {
        const hay = `${s.name} ${s.regdNo} ${s.room} ${s.collegeName} ${s.department} ${s.course}`.toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
  }, [students, floorFilter, acFilter, q]);

  if (qRes.data && !qRes.data.isRep) {
    return <p className="text-sm text-muted-foreground">You are not a hostel representative.</p>;
  }

  const nextMeeting = upcomingMeetings[0];
  const reload = () => { void qc.invalidateQueries({ queryKey: ["hostel-rep"] }); };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Hostel Representative"
        description={
          blockInfo
            ? `${blockInfo.name}${blockInfo.area ? ` (${blockInfo.area})` : ""} · My Room ${qRes.data?.myRoom || "—"}`
            : "Manage block coordination, meetings, and common-area issues."
        }
        actions={
          <Button size="sm" onClick={() => setIssueOpen(true)}>
            <Plus className="h-4 w-4 mr-1.5" />
            Report Block Issue
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5" /> Block Occupancy
          </p>
          <p className="text-xl font-semibold">
            {blockInfo ? `${blockInfo.occupiedBeds} / ${blockInfo.totalBeds}` : students.length}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {blockInfo ? `${blockInfo.rooms} rooms · ${blockInfo.floors} floors` : "Loading..."}
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" /> Block Residents
          </p>
          <p className="text-xl font-semibold">{students.length}</p>
          <p className="text-[11px] text-muted-foreground">
            {students.filter((s) => s.ac).length} AC · {students.filter((s) => !s.ac).length} Non-AC
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <CalendarDays className="h-3.5 w-3.5" /> HR Meetings
          </p>
          <p className="text-xl font-semibold">{meetings.length}</p>
          <p className="text-[11px] text-muted-foreground truncate">
            {nextMeeting ? `Next: ${fmtMeetingDate(nextMeeting.date)} ${fmtMeetingTime(nextMeeting.time)}` : "No upcoming meetings"}
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5" /> Block Issues
          </p>
          <p className="text-xl font-semibold">{blockIssues.length}</p>
          <p className="text-[11px] text-muted-foreground">
            {pendingIssues} pending · {blockIssues.length - pendingIssues} completed
          </p>
        </div>
      </div>

      {contacts && (contacts.wardens.length > 0 || contacts.caretakers.length > 0 || contacts.reps.length > 0) && (
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-xl border bg-card p-4 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Block Warden(s)</p>
            {contacts.wardens.length > 0 ? (
              <div className="space-y-1.5 text-xs">
                {contacts.wardens.map((w) => (
                  <div key={w.uid} className="space-y-0.5">
                    <p className="font-semibold text-sm">{w.name}</p>
                    {w.mobile && (
                      <p className="text-muted-foreground inline-flex items-center gap-1">
                        <Phone className="h-3 w-3" /> {w.mobile}
                      </p>
                    )}
                    {w.email && <p className="text-muted-foreground truncate">{w.email}</p>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No warden assigned yet.</p>
            )}
          </div>

          <div className="rounded-xl border bg-card p-4 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Caretakers &amp; Ayahs</p>
            {contacts.caretakers.length > 0 ? (
              <div className="space-y-1.5 text-xs">
                {contacts.caretakers.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-sm">{c.name}</p>
                      {c.mobile && <p className="text-muted-foreground">{c.mobile}</p>}
                    </div>
                    <Badge variant="outline">{c.role === "AYAH" ? "Ayah" : "Caretaker"}</Badge>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No caretakers or ayahs listed.</p>
            )}
          </div>

          <div className="rounded-xl border bg-card p-4 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Block Representatives</p>
            {contacts.reps.length > 0 ? (
              <div className="space-y-1.5 text-xs">
                {contacts.reps.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sm">{r.name}</span>
                    <span className="text-muted-foreground">{r.regdNo || "HR"}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No co-representatives listed.</p>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={tab === "residents" ? "default" : "outline"} onClick={() => setTab("residents")}>
          Block Residents ({students.length})
        </Button>
        <Button size="sm" variant={tab === "meetings" ? "default" : "outline"} onClick={() => setTab("meetings")}>
          HR Meetings ({meetings.length})
        </Button>
        <Button size="sm" variant={tab === "issues" ? "default" : "outline"} onClick={() => setTab("issues")}>
          Block Issues{pendingIssues > 0 ? ` (${pendingIssues} pending)` : ` (${blockIssues.length})`}
        </Button>
      </div>

      {tab === "residents" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
            <div className="space-y-1.5">
              <Label htmlFor="rep-filter-floor" className="text-xs text-muted-foreground">Floor</Label>
              <Select value={floorFilter} onValueChange={setFloorFilter}>
                <SelectTrigger id="rep-filter-floor" className="w-full sm:w-44 bg-background">
                  <SelectValue placeholder="All Floors" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Floors</SelectItem>
                  {floors.map((f) => (
                    <SelectItem key={f} value={String(f)}>{f === 0 ? "Ground Floor" : `Floor ${f}`}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rep-filter-ac" className="text-xs text-muted-foreground">Room Type</Label>
              <Select value={acFilter} onValueChange={setAcFilter}>
                <SelectTrigger id="rep-filter-ac" className="w-full sm:w-40 bg-background">
                  <SelectValue placeholder="All Types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Types</SelectItem>
                  <SelectItem value="AC">AC</SelectItem>
                  <SelectItem value="NON_AC">Non-AC</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5 flex-1 min-w-[200px] sm:max-w-sm">
              <Label htmlFor="rep-filter-search" className="text-xs text-muted-foreground">Search Resident</Label>
              <Input
                id="rep-filter-search"
                placeholder="Search name, Regd. No, room, college, branch"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left bg-muted/40">
                  <th className="p-2.5">Room</th>
                  <th className="p-2.5">Floor</th>
                  <th className="p-2.5">Bed</th>
                  <th className="p-2.5">Name</th>
                  <th className="p-2.5">Regd. No</th>
                  <th className="p-2.5">College</th>
                  <th className="p-2.5">Course / Dept</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.map((s) => (
                  <tr key={s.studentId} className="border-b last:border-0 hover:bg-muted/20">
                    <td className="p-2.5 whitespace-nowrap">
                      <span className="font-medium">{s.room}</span>{" "}
                      <Badge variant="outline" className="text-[10px]">{s.ac ? "AC" : "Non-AC"}</Badge>
                    </td>
                    <td className="p-2.5 whitespace-nowrap">{s.floor === 0 ? "Ground" : `Floor ${s.floor}`}</td>
                    <td className="p-2.5">{s.bedNo}</td>
                    <td className="p-2.5 font-medium">
                      {s.name}{" "}
                      {s.isRep && <Badge variant="secondary" className="ml-1 text-[10px]">HR</Badge>}
                    </td>
                    <td className="p-2.5">{s.regdNo || "—"}</td>
                    <td className="p-2.5 text-xs text-muted-foreground">{s.collegeName || "—"}</td>
                    <td className="p-2.5 text-xs text-muted-foreground">
                      {[s.course, s.department, s.year ? `Year ${s.year}` : null].filter(Boolean).join(" · ") || "—"}
                    </td>
                  </tr>
                ))}
                {!filteredStudents.length && (
                  <tr>
                    <td className="p-4 text-muted-foreground" colSpan={7}>
                      {qRes.isLoading ? "Loading block residents..." : "No residents match the selected filters."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "meetings" && (
        <div className="space-y-4">
          {upcomingMeetings.length > 0 && (
            <div className="space-y-2.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Upcoming Meetings ({upcomingMeetings.length})</p>
              {upcomingMeetings.map((m) => (
                <MeetingCard key={m.id} meeting={m} repId={qRes.data?.repId} onOpenDetails={() => setDetailsMeeting(m)} onOpenNotes={() => setNotesMeeting(m)} />
              ))}
            </div>
          )}

          {pastMeetings.length > 0 && (
            <div className="space-y-2.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Past &amp; Recorded Meetings ({pastMeetings.length})</p>
              {pastMeetings.map((m) => (
                <MeetingCard key={m.id} meeting={m} repId={qRes.data?.repId} onOpenDetails={() => setDetailsMeeting(m)} onOpenNotes={() => setNotesMeeting(m)} />
              ))}
            </div>
          )}

          {!meetings.length && (
            <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
              {qRes.isLoading ? "Loading HR meetings..." : "No HR meetings scheduled yet."}
            </div>
          )}
        </div>
      )}

      {tab === "issues" && (
        <div className="space-y-3">
          {blockIssues.map((issue) => (
            <div key={issue.id} className="rounded-xl border bg-card p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{issue.category}</Badge>
                  {issue.locationDetail && <Badge variant="secondary">{issue.locationDetail}</Badge>}
                  <Badge
                    variant={issue.status === "COMPLETED" ? "secondary" : "destructive"}
                    className={issue.status === "COMPLETED" ? "bg-emerald-600 text-white hover:bg-emerald-600" : undefined}
                  >
                    {issue.status}
                  </Badge>
                </div>
                <span className="text-[11px] text-muted-foreground">{fmtDateTime(issue.createdAtMs)}</span>
              </div>
              <p className="font-semibold text-base">{issue.title}</p>
              <p className="text-sm whitespace-pre-wrap">{issue.description}</p>
              {issue.resolutionNote && (
                <p className="text-xs text-muted-foreground bg-muted/40 rounded-lg p-2.5">
                  <span className="font-semibold text-foreground">Resolution Note:</span> {issue.resolutionNote}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>Reported by {issue.studentName}{issue.regdNo ? ` (${issue.regdNo})` : ""}</span>
                {issue.status === "COMPLETED" && issue.resolvedByName && (
                  <span>Completed by {issue.resolvedByName}</span>
                )}
              </div>
            </div>
          ))}

          {!blockIssues.length && (
            <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
              {qRes.isLoading ? "Loading block issues..." : "No block / common-area issues reported yet."}
            </div>
          )}
        </div>
      )}

      {issueOpen && (
        <ReportBlockIssueDialog
          blockName={blockInfo?.name ?? qRes.data?.block ?? ""}
          onClose={() => setIssueOpen(false)}
          onSubmitted={() => { setIssueOpen(false); setTab("issues"); reload(); }}
        />
      )}

      {detailsMeeting && (
        <StudentMeetingDetailsDialog
          meeting={detailsMeeting}
          repId={qRes.data?.repId}
          onClose={() => setDetailsMeeting(null)}
          onOpenNotes={() => setNotesMeeting(detailsMeeting)}
        />
      )}

      {notesMeeting && (
        <StudentMeetingNotesDialog
          meeting={notesMeeting}
          onClose={() => setNotesMeeting(null)}
        />
      )}
    </div>
  );
}

function MeetingCard({
  meeting: m,
  repId,
  onOpenDetails,
  onOpenNotes,
}: {
  meeting: HostelRepMeeting;
  repId?: string;
  onOpenDetails: () => void;
  onOpenNotes: () => void;
}) {
  const me = repId ? m.invitedReps.find((r) => r.repId === repId) : undefined;
  const attendedCount = m.invitedReps.filter((r) => r.attended).length;
  const hasRecord = m.sharedWithAdmin || Boolean(m.meetingNotes) || hasMeetingStarted(m.date, m.time);

  return (
    <div className="rounded-xl border bg-card p-4 space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{m.blockName || "All Hostel Blocks"}</Badge>
            {me?.attended ? (
              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 gap-1">
                <CheckCircle2 className="h-3 w-3" /> Attended
              </Badge>
            ) : hasRecord ? (
              <Badge variant="outline">
                {me && (m.sharedWithAdmin || m.meetingNotes) ? "Did Not Attend" : "Completed"} ({attendedCount}/{m.invitedReps.length})
              </Badge>
            ) : (
              <Badge variant="secondary">Scheduled</Badge>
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
          <Button size="sm" variant="outline" onClick={onOpenDetails}>
            <Eye className="h-3.5 w-3.5 mr-1.5" />
            Details
          </Button>
          {m.meetingNotes && (
            <Button size="sm" variant="outline" onClick={onOpenNotes}>
              <FileText className="h-3.5 w-3.5 mr-1.5" />
              Notes
            </Button>
          )}
        </div>
      </div>
      {m.agenda && (
        <p className="text-xs text-muted-foreground line-clamp-2">
          <strong className="text-foreground">Regarding:</strong> {m.agenda}
        </p>
      )}
      <p className="text-[11px] text-muted-foreground border-t pt-2">
        Called by {m.createdByName}{m.meetingNotes ? " · Meeting notes available" : ""}
      </p>
    </div>
  );
}

function StudentMeetingDetailsDialog({
  meeting: m, repId, onClose, onOpenNotes,
}: {
  meeting: HostelRepMeeting;
  repId?: string;
  onClose: () => void;
  onOpenNotes: () => void;
}) {
  const me = repId ? m.invitedReps.find((r) => r.repId === repId) : undefined;
  const attendedCount = m.invitedReps.filter((r) => r.attended).length;
  const hasRecord = m.sharedWithAdmin || Boolean(m.meetingNotes);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle className="pr-6">{m.title}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{m.blockName || "All Hostel Blocks"}</Badge>
            {me?.attended ? (
              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 gap-1">
                <CheckCircle2 className="h-3 w-3" /> Attended
              </Badge>
            ) : hasRecord ? (
              <Badge variant="outline">{me ? "Did Not Attend" : "Recorded"}</Badge>
            ) : (
              <Badge variant="secondary">Scheduled</Badge>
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

          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground border-t pt-3">
            <span>Called by {m.createdByName}{hasRecord ? ` · ${attendedCount}/${m.invitedReps.length} HRs attended` : ""}</span>
            {m.meetingNotes && (
              <Button size="sm" variant="outline" onClick={onOpenNotes}>
                <FileText className="h-3.5 w-3.5 mr-1.5" />
                Notes
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function StudentMeetingNotesDialog({
  meeting: m,
  onClose,
}: {
  meeting: HostelRepMeeting;
  onClose: () => void;
}) {
  const attendedCount = m.invitedReps.filter((r) => r.attended).length;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle className="pr-6">Meeting Notes — {m.title}</DialogTitle></DialogHeader>
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground rounded-lg border bg-muted/20 px-3 py-2">
            <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> {fmtMeetingDate(m.date)}</span>
            <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> {fmtMeetingTime(m.time)}</span>
            <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {m.venue}</span>
          </div>
          <div className="rounded-xl border bg-muted/20 p-3.5 space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Meeting Notes ({attendedCount}/{m.invitedReps.length} HRs attended)
            </p>
            <p className="text-sm whitespace-pre-wrap leading-relaxed">{m.meetingNotes}</p>
          </div>
          <p className="text-[11px] text-muted-foreground">Called by {m.createdByName}</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ReportBlockIssueDialog({
  blockName, onClose, onSubmitted,
}: {
  blockName: string;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const [locationDetail, setLocationDetail] = useState("");
  const [category, setCategory] = useState(ISSUE_CATEGORIES[0]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await api("/api/college/student/me/hostel-issues", "POST", {
        issueScope: "BLOCK",
        locationDetail,
        category,
        title,
        description,
      });
      toast({ title: "Block issue reported to Warden and Deputy Chief Warden." });
      onSubmitted();
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : "Unable to submit block issue.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md">
        <DialogHeader><DialogTitle>Report Block / Common-Area Issue</DialogTitle></DialogHeader>
        <div className="space-y-3.5">
          {blockName && (
            <p className="text-xs text-muted-foreground">Block: <strong className="text-foreground">{blockName}</strong></p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Location in Block *</Label>
              <Input value={locationDetail} onChange={(e) => setLocationDetail(e.target.value)} placeholder="e.g. Floor 1 Corridor, Washroom" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Category *</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ISSUE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Issue Title *</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Corridor tube light flickering" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Description *</Label>
            <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe the common-area or block-level issue." />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "Submitting..." : "Submit Block Issue"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
