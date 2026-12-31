"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Trophy,
  UserPlus,
  Users,
} from "lucide-react";
import { pickDefaultSportsSessionId, type SportsAttendanceWindow } from "@/lib/sports/logic";
import type {
  SportsAttendanceEntry,
  SportsEnrollment,
  SportsEvent,
  SportsEventParticipant,
  SportsGame,
  SportsSession,
} from "@/types";

type TabKey = "sessions" | "students" | "attendance" | "events";

const WEEKDAYS = [
  { val: 1, label: "Mon" },
  { val: 2, label: "Tue" },
  { val: 3, label: "Wed" },
  { val: 4, label: "Thu" },
  { val: 5, label: "Fri" },
  { val: 6, label: "Sat" },
  { val: 0, label: "Sun" },
];

interface LookupStudent {
  studentId: string;
  rollNumber: string;
  name: string;
  collegeId: string;
  collegeName: string;
  department: string;
  year: number;
  sectionName: string;
  mobileNo?: string;
}

function todayIst(): string {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

export default function CoachSportsWorkspacePage() {
  const [tab, setTab] = useState<TabKey>("sessions");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [games, setGames] = useState<SportsGame[]>([]);
  const [selectedGameId, setSelectedGameId] = useState<string>("");
  const [sessions, setSessions] = useState<SportsSession[]>([]);
  const [enrollments, setEnrollments] = useState<SportsEnrollment[]>([]);
  const [events, setEvents] = useState<SportsEvent[]>([]);
  const [participants, setParticipants] = useState<SportsEventParticipant[]>([]);

  // Session create/edit dialog
  const [sessionDialogOpen, setSessionDialogOpen] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [sessionForm, setSessionForm] = useState({
    name: "",
    startTime: "06:30",
    endTime: "08:00",
    daysOfWeek: [1, 2, 3, 4, 5, 6] as number[],
  });
  const [savingSession, setSavingSession] = useState(false);

  // Student exact regd no lookup
  const [regdQuery, setRegdQuery] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupMatches, setLookupMatches] = useState<LookupStudent[]>([]);
  const [lookupDone, setLookupDone] = useState(false);
  const [assignSessionId, setAssignSessionId] = useState("");
  const [addingStudentId, setAddingStudentId] = useState<string | null>(null);

  // Student attendance tab
  const [attSessionId, setAttSessionId] = useState("");
  const [attDate, setAttDate] = useState<string>(todayIst);
  const [attEntries, setAttEntries] = useState<SportsAttendanceEntry[]>([]);
  const [attWindow, setAttWindow] = useState<SportsAttendanceWindow | null>(null);
  const [attNotes, setAttNotes] = useState("");
  const [loadingAtt, setLoadingAtt] = useState(false);
  const [savingAtt, setSavingAtt] = useState(false);

  // Create Event dialog
  const [eventDialogOpen, setEventDialogOpen] = useState(false);
  const [eventForm, setEventForm] = useState({
    title: "",
    venue: "",
    fromDate: todayIst(),
    toDate: todayIst(),
    description: "",
    studentsAmount: "0",
    studentsRemarks: "",
    collegeAmount: "0",
    collegeRemarks: "",
  });
  const [selectedParticipantKeys, setSelectedParticipantKeys] = useState<Set<string>>(new Set());
  const [savingEvent, setSavingEvent] = useState(false);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [gRes, eRes] = await Promise.all([
        fetch("/api/college/sports/my-games"),
        fetch("/api/college/sports/events"),
      ]);
      const [gJson, eJson] = await Promise.all([gRes.json(), eRes.json()]);
      if (!gRes.ok) throw new Error(gJson.error || "Failed to load assigned games.");
      if (!eRes.ok) throw new Error(eJson.error || "Failed to load events.");

      const loadedGames: SportsGame[] = gJson.games ?? [];
      setGames(loadedGames);
      setSessions(gJson.sessions ?? []);
      setEnrollments(gJson.enrollments ?? []);
      setEvents(eJson.events ?? []);
      setParticipants(eJson.participants ?? []);

      setSelectedGameId((prev) =>
        prev && loadedGames.some((g) => g.id === prev) ? prev : loadedGames[0]?.id ?? ""
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load sports data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const gameSessions = sessions.filter((s) => s.gameId === selectedGameId);
  const activeGameSessions = gameSessions.filter((s) => s.isActive);
  const gameEnrollments = enrollments.filter((e) => e.gameId === selectedGameId);
  const gameEvents = events.filter((e) => e.gameId === selectedGameId);

  useEffect(() => {
    const activeForGame = sessions.filter((s) => s.gameId === selectedGameId && s.isActive);
    if (activeForGame.length > 0) {
      const preferred = pickDefaultSportsSessionId(activeForGame);
      setAssignSessionId((prev) =>
        activeForGame.some((s) => s.id === prev) ? prev : preferred
      );
      setAttSessionId((prev) =>
        activeForGame.some((s) => s.id === prev) ? prev : preferred
      );
    } else {
      setAssignSessionId("");
      setAttSessionId("");
    }
  }, [selectedGameId, sessions]);

  const loadSessionAttendance = useCallback(async () => {
    if (!selectedGameId || !attSessionId) {
      setAttEntries([]);
      return;
    }
    setLoadingAtt(true);
    setError("");
    try {
      const res = await fetch(
        `/api/college/sports/attendance?gameId=${encodeURIComponent(selectedGameId)}&sessionId=${encodeURIComponent(attSessionId)}&date=${encodeURIComponent(attDate)}`
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load session attendance.");
      setAttEntries(json.entries ?? []);
      setAttWindow(json.attendanceWindow ?? null);
      setAttNotes(json.record?.notes ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load attendance.");
    } finally {
      setLoadingAtt(false);
    }
  }, [selectedGameId, attSessionId, attDate]);

  useEffect(() => {
    if (tab === "attendance" && attSessionId) {
      void loadSessionAttendance();
    }
  }, [tab, attSessionId, attDate, loadSessionAttendance]);

  const openCreateSession = () => {
    setEditingSessionId(null);
    setSessionForm({
      name: "",
      startTime: "06:30",
      endTime: "08:00",
      daysOfWeek: [1, 2, 3, 4, 5, 6],
    });
    setSessionDialogOpen(true);
  };

  const openEditSession = (s: SportsSession) => {
    setEditingSessionId(s.id);
    setSessionForm({
      name: s.name,
      startTime: s.startTime,
      endTime: s.endTime,
      daysOfWeek: [...s.daysOfWeek],
    });
    setSessionDialogOpen(true);
  };

  const handleSaveSession = async () => {
    if (!selectedGameId) return;
    setSavingSession(true);
    setError("");
    setSuccess("");
    try {
      const url = editingSessionId
        ? `/api/college/sports/sessions/${editingSessionId}`
        : "/api/college/sports/sessions";
      const res = await fetch(url, {
        method: editingSessionId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameId: selectedGameId, ...sessionForm }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save session.");
      setSessionDialogOpen(false);
      setEditingSessionId(null);
      setSessionForm({ name: "", startTime: "06:30", endTime: "08:00", daysOfWeek: [1, 2, 3, 4, 5, 6] });
      setSuccess(
        `${editingSessionId ? "Updated" : "Created"} ${json.session.name} session (${json.session.startTime} - ${json.session.endTime}).`
      );
      await loadWorkspace();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save session.");
    } finally {
      setSavingSession(false);
    }
  };

  const handleDeleteSession = async (s: SportsSession) => {
    if (!window.confirm(`Delete session "${s.name}"?`)) return;
    setError("");
    try {
      const res = await fetch(`/api/college/sports/sessions/${s.id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Cannot delete session.");
      await loadWorkspace();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed.");
    }
  };

  const handleLookupStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGameId) return;
    setLookupLoading(true);
    setLookupDone(false);
    setError("");
    try {
      const res = await fetch(
        `/api/college/sports/students/lookup?gameId=${encodeURIComponent(selectedGameId)}&regdNo=${encodeURIComponent(regdQuery)}`
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Lookup failed.");
      setLookupMatches(json.students ?? []);
      setLookupDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lookup failed.");
      setLookupMatches([]);
    } finally {
      setLookupLoading(false);
    }
  };

  const handleEnrollStudent = async (st: LookupStudent) => {
    if (!selectedGameId || !assignSessionId) {
      setError("Create and select a session (e.g. Morning or Evening) before adding students.");
      return;
    }
    setAddingStudentId(st.studentId);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/college/sports/enrollments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gameId: selectedGameId,
          sessionId: assignSessionId,
          studentCollegeId: st.collegeId,
          studentId: st.studentId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to add student.");
      setSuccess(`Assigned ${st.name} (${st.rollNumber}) to ${json.enrollment.sessionName}.`);
      setRegdQuery("");
      setLookupMatches([]);
      setLookupDone(false);
      await loadWorkspace();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enrollment failed.");
    } finally {
      setAddingStudentId(null);
    }
  };

  const handleMoveEnrollmentSession = async (enr: SportsEnrollment, nextSessionId: string) => {
    setError("");
    try {
      const res = await fetch(`/api/college/sports/enrollments/${enr.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: nextSessionId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update session.");
      setSuccess(`Moved ${enr.studentName} to ${json.enrollment.sessionName}.`);
      await loadWorkspace();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed.");
    }
  };

  const handleRemoveEnrollment = async (enr: SportsEnrollment) => {
    if (!window.confirm(`Remove ${enr.studentName} (${enr.rollNumber}) from this game?`)) return;
    setError("");
    try {
      const res = await fetch(`/api/college/sports/enrollments/${enr.id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Remove failed.");
      await loadWorkspace();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Remove failed.");
    }
  };

  const handleSaveAttendance = async () => {
    if (!selectedGameId || !attSessionId) return;
    setSavingAtt(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/college/sports/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gameId: selectedGameId,
          sessionId: attSessionId,
          date: attDate,
          notes: attNotes,
          entries: attEntries.map((e) => ({ enrollmentId: e.enrollmentId, status: e.status })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save attendance.");
      setSuccess(`Saved attendance (${json.record.presentCount}/${json.record.totalStudents} present).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save attendance.");
    } finally {
      setSavingAtt(false);
    }
  };

  const handleCreateEvent = async () => {
    if (!selectedGameId) return;
    setSavingEvent(true);
    setError("");
    setSuccess("");
    try {
      const targets = Array.from(selectedParticipantKeys).map((key) => {
        const [collegeId, studentId] = key.split("::");
        return { collegeId, studentId };
      });
      const res = await fetch("/api/college/sports/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gameId: selectedGameId,
          title: eventForm.title,
          venue: eventForm.venue,
          fromDate: eventForm.fromDate,
          toDate: eventForm.toDate,
          description: eventForm.description,
          budget: {
            studentsAffording: {
              amount: Number(eventForm.studentsAmount || 0),
              remarks: eventForm.studentsRemarks,
            },
            collegeAffording: {
              amount: Number(eventForm.collegeAmount || 0),
              remarks: eventForm.collegeRemarks,
            },
          },
          participants: targets,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to create event.");
      setEventDialogOpen(false);
      setEventForm({
        title: "",
        venue: "",
        fromDate: todayIst(),
        toDate: todayIst(),
        description: "",
        studentsAmount: "0",
        studentsRemarks: "",
        collegeAmount: "0",
        collegeRemarks: "",
      });
      setSelectedParticipantKeys(new Set());
      setSuccess(
        `Created event "${json.event.title}". Budget sent to Vice Principal; ${json.addedParticipants?.length ?? 0} student request(s) sent to VP -> Class Teacher.`
      );
      await loadWorkspace();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Event creation failed.");
    } finally {
      setSavingEvent(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-14 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading Sports Workspace...
      </div>
    );
  }

  if (games.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-slate-600">
          You have not been assigned to any active Location Sports game by College Admin yet.
        </CardContent>
      </Card>
    );
  }

  const totalBudget =
    (Number(eventForm.studentsAmount || 0) || 0) + (Number(eventForm.collegeAmount || 0) || 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Sports & Coaching Workspace</h1>
          <p className="text-sm text-slate-600">
            Manage practice sessions, enroll students by exact Regd. No across location colleges, take attendance, and submit events & budgets.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Label className="text-xs text-slate-500">Game</Label>
          <Select value={selectedGameId} onValueChange={setSelectedGameId}>
            <SelectTrigger className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {games.map((g) => (
                <SelectItem key={g.id} value={g.id}>
                  {g.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}
      {success && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {success}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {(
          [
            { key: "sessions", label: `Sessions (${gameSessions.length})`, icon: CalendarDays },
            { key: "students", label: `Students (${gameEnrollments.length})`, icon: Users },
            { key: "attendance", label: "Attendance", icon: ClipboardCheck },
            { key: "events", label: `Events & Budget (${gameEvents.length})`, icon: Trophy },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <Button
              key={item.key}
              variant={tab === item.key ? "default" : "ghost"}
              size="sm"
              onClick={() => setTab(item.key)}
            >
              <Icon className="mr-1.5 h-4 w-4" />
              {item.label}
            </Button>
          );
        })}
      </div>

      {tab === "sessions" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-600">
              WhatsApp reminders go out automatically to enrolled students 20 minutes before each active session starts.
            </p>
            <Button onClick={openCreateSession}>
              <Plus className="mr-1.5 h-4 w-4" /> Add Session
            </Button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {gameSessions.length === 0 ? (
              <Card className="sm:col-span-2 lg:col-span-3">
                <CardContent className="py-10 text-center text-sm text-slate-500">
                  No sessions configured yet (e.g. Morning, Evening). Create one before adding students.
                </CardContent>
              </Card>
            ) : (
              gameSessions.map((s) => (
                <Card key={s.id}>
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardTitle className="text-base">{s.name}</CardTitle>
                        <CardDescription>
                          {s.startTime} – {s.endTime}
                        </CardDescription>
                      </div>
                      <Badge variant={s.isActive ? "default" : "secondary"}>
                        {s.isActive ? "Active" : "Paused"}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs text-slate-600">
                    <div>
                      Days:{" "}
                      {s.daysOfWeek
                        .map((d) => WEEKDAYS.find((w) => w.val === d)?.label ?? d)
                        .join(", ")}
                    </div>
                    <div className="flex items-center justify-between">
                      <span>
                        {gameEnrollments.filter((e) => e.sessionId === s.id).length} enrolled student(s)
                      </span>
                      <div className="inline-flex gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Edit session"
                          onClick={() => openEditSession(s)}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-600"
                          title="Delete session"
                          onClick={() => void handleDeleteSession(s)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "students" && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Add Student by Registration Number</CardTitle>
              <CardDescription>
                Enter the exact student Registration Number to locate a student from any participating college in your location. Full student directories are hidden for privacy.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={handleLookupStudent} className="flex flex-col gap-3 sm:flex-row">
                <Input
                  placeholder="Enter exact Registration Number (e.g. 23PA1A0501)"
                  value={regdQuery}
                  onChange={(e) => setRegdQuery(e.target.value)}
                  className="sm:max-w-xs"
                />
                <Select value={assignSessionId} onValueChange={setAssignSessionId}>
                  <SelectTrigger className="sm:w-52">
                    <SelectValue placeholder="Target session" />
                  </SelectTrigger>
                  <SelectContent>
                    {activeGameSessions.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name} ({s.startTime})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button type="submit" disabled={lookupLoading || !regdQuery.trim()}>
                  <Search className="mr-1.5 h-4 w-4" />
                  {lookupLoading ? "Searching..." : "Find Student"}
                </Button>
              </form>

              {lookupDone && lookupMatches.length === 0 && (
                <p className="text-sm text-slate-500">No active student found with that exact registration number in participating colleges.</p>
              )}

              {lookupMatches.map((st) => (
                <div
                  key={`${st.collegeId}_${st.studentId}`}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 sm:flex-row sm:items-center"
                >
                  <div className="text-sm">
                    <p className="font-semibold text-slate-900">
                      {st.name} <span className="text-slate-600">({st.rollNumber})</span>
                    </p>
                    <p className="text-xs text-slate-600">
                      {st.collegeName} · {st.department} · Year {st.year} · Section {st.sectionName}
                      {st.mobileNo ? ` · Mobile: ${st.mobileNo}` : " · No mobile on record"}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={addingStudentId === st.studentId || !assignSessionId}
                    onClick={() => void handleEnrollStudent(st)}
                  >
                    <UserPlus className="mr-1.5 h-4 w-4" />
                    {addingStudentId === st.studentId ? "Adding..." : "Assign to Session"}
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Enrolled Students ({gameEnrollments.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {gameEnrollments.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">No students added to this game yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                        <th className="py-2 pr-3">Regd. No</th>
                        <th className="py-2 pr-3">Student</th>
                        <th className="py-2 pr-3">College</th>
                        <th className="py-2 pr-3">Class</th>
                        <th className="py-2 pr-3">Session</th>
                        <th className="py-2 text-right">Remove</th>
                      </tr>
                    </thead>
                    <tbody>
                      {gameEnrollments.map((enr) => (
                        <tr key={enr.id} className="border-b border-slate-100">
                          <td className="py-2.5 pr-3 font-medium">{enr.rollNumber}</td>
                          <td className="py-2.5 pr-3">{enr.studentName}</td>
                          <td className="py-2.5 pr-3 text-slate-600">{enr.collegeName}</td>
                          <td className="py-2.5 pr-3 text-slate-600">
                            {enr.department} Y{enr.year}-{enr.sectionName}
                          </td>
                          <td className="py-2.5 pr-3">
                            <Select
                              value={enr.sessionId}
                              onValueChange={(nextId) => void handleMoveEnrollmentSession(enr, nextId)}
                            >
                              <SelectTrigger className="h-8 w-40">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {activeGameSessions.map((s) => (
                                  <SelectItem key={s.id} value={s.id}>
                                    {s.name} ({s.startTime})
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </td>
                          <td className="py-2.5 text-right">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-red-600"
                              onClick={() => void handleRemoveEnrollment(enr)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "attendance" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-base">Mark Session Attendance</CardTitle>
                <CardDescription>Select session and date to record student attendance.</CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <Select value={attSessionId} onValueChange={setAttSessionId}>
                  <SelectTrigger className="w-52">
                    <SelectValue placeholder="Select session" />
                  </SelectTrigger>
                  <SelectContent>
                    {activeGameSessions.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name} ({s.startTime}–{s.endTime})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="date"
                  value={attDate}
                  onChange={(e) => setAttDate(e.target.value)}
                  className="w-40"
                />
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {attWindow && !attWindow.isOpen && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                <Clock className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{attWindow.reason || "Attendance marking is closed outside this session's time window."}</span>
              </div>
            )}
            {loadingAtt ? (
              <div className="py-8 text-center text-sm text-slate-500">Loading session roster...</div>
            ) : attEntries.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500">
                No enrolled students in this session.
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                        <th className="py-2 pr-3">Regd. No</th>
                        <th className="py-2 pr-3">Name</th>
                        <th className="py-2 pr-3">College</th>
                        <th className="py-2 pr-3">Class</th>
                        <th className="py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {attEntries.map((entry, idx) => (
                        <tr key={entry.enrollmentId} className="border-b border-slate-100">
                          <td className="py-2.5 pr-3 font-medium">{entry.rollNumber}</td>
                          <td className="py-2.5 pr-3">{entry.studentName}</td>
                          <td className="py-2.5 pr-3 text-slate-600">{entry.collegeName}</td>
                          <td className="py-2.5 pr-3 text-slate-600">{entry.sectionName}</td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex gap-1">
                              <Button
                                size="sm"
                                disabled={attWindow ? !attWindow.isOpen : false}
                                variant={entry.status === "PRESENT" ? "default" : "outline"}
                                onClick={() =>
                                  setAttEntries((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, status: "PRESENT" } : row))
                                  )
                                }
                              >
                                Present
                              </Button>
                              <Button
                                size="sm"
                                disabled={attWindow ? !attWindow.isOpen : false}
                                variant={entry.status === "ABSENT" ? "destructive" : "outline"}
                                onClick={() =>
                                  setAttEntries((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, status: "ABSENT" } : row))
                                  )
                                }
                              >
                                Absent
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <Input
                    placeholder="Session remarks (optional)"
                    value={attNotes}
                    disabled={attWindow ? !attWindow.isOpen : false}
                    onChange={(e) => setAttNotes(e.target.value)}
                    className="sm:max-w-md"
                  />
                  <Button
                    disabled={savingAtt || (attWindow ? !attWindow.isOpen : false)}
                    onClick={() => void handleSaveAttendance()}
                  >
                    <CheckCircle2 className="mr-1.5 h-4 w-4" />
                    {savingAtt ? "Saving..." : attWindow && !attWindow.isOpen ? "Attendance Closed" : "Save Attendance"}
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {tab === "events" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-600">
              Event budgets (Students Affording & College Affording) go to Vice Principal. Student participation requests go to Vice Principal first, then to each student&apos;s Class Teacher for On-Duty approval.
            </p>
            <Button onClick={() => setEventDialogOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" /> Create Event
            </Button>
          </div>

          {gameEvents.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-slate-500">
                No sports events created for this game yet.
              </CardContent>
            </Card>
          ) : (
            gameEvents.map((ev) => {
              const evParts = participants.filter((p) => p.eventId === ev.id);
              return (
                <Card key={ev.id}>
                  <CardHeader className="pb-2">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <CardTitle className="text-base">{ev.title}</CardTitle>
                        <CardDescription>
                          {ev.fromDate} to {ev.toDate}
                          {ev.venue ? ` · ${ev.venue}` : ""} · Created by {ev.createdByName}
                        </CardDescription>
                      </div>
                      <Badge
                        variant={
                          ev.budgetApproval.status === "APPROVED"
                            ? "default"
                            : ev.budgetApproval.status === "REJECTED"
                              ? "destructive"
                              : "secondary"
                        }
                      >
                        Budget ({ev.budgetApproval.status})
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="overflow-x-auto rounded-md border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600">
                          <tr>
                            <th className="px-3 py-2">Budget Component</th>
                            <th className="px-3 py-2">Amount (Rs.)</th>
                            <th className="px-3 py-2">Remarks</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr className="border-t border-slate-100">
                            <td className="px-3 py-2 font-medium">Students Affording</td>
                            <td className="px-3 py-2">{ev.budget.studentsAffording.amount}</td>
                            <td className="px-3 py-2 text-slate-600">
                              {ev.budget.studentsAffording.remarks || "-"}
                            </td>
                          </tr>
                          <tr className="border-t border-slate-100">
                            <td className="px-3 py-2 font-medium">College Affording</td>
                            <td className="px-3 py-2">{ev.budget.collegeAffording.amount}</td>
                            <td className="px-3 py-2 text-slate-600">
                              {ev.budget.collegeAffording.remarks || "-"}
                            </td>
                          </tr>
                          <tr className="border-t border-slate-200 bg-slate-50 font-semibold">
                            <td className="px-3 py-2">Total Budget</td>
                            <td className="px-3 py-2">{ev.budget.totalAmount}</td>
                            <td className="px-3 py-2 text-slate-600">
                              {ev.budgetApproval.decidedByName
                                ? `VP: ${ev.budgetApproval.decidedByName}`
                                : "Awaiting VP approval"}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Assigned Students ({evParts.length})
                      </p>
                      {evParts.length === 0 ? (
                        <p className="text-xs text-slate-500">No students assigned to this event.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 text-slate-500">
                                <th className="py-1.5 pr-3">Regd. No</th>
                                <th className="py-1.5 pr-3">Student</th>
                                <th className="py-1.5 pr-3">College & Class</th>
                                <th className="py-1.5 pr-3">Class Teacher</th>
                                <th className="py-1.5">Approval Status</th>
                              </tr>
                            </thead>
                            <tbody>
                              {evParts.map((p) => (
                                <tr key={p.id} className="border-b border-slate-100">
                                  <td className="py-1.5 pr-3 font-medium">{p.rollNumber}</td>
                                  <td className="py-1.5 pr-3">{p.studentName}</td>
                                  <td className="py-1.5 pr-3 text-slate-600">
                                    {p.collegeName} ({p.department} Y{p.year}-{p.sectionName})
                                  </td>
                                  <td className="py-1.5 pr-3 text-slate-600">
                                    {p.classTeacherName || "Unassigned"}
                                  </td>
                                  <td className="py-1.5">
                                    <Badge
                                      variant={
                                        p.status === "APPROVED"
                                          ? "default"
                                          : p.status === "REJECTED"
                                            ? "destructive"
                                            : "secondary"
                                      }
                                    >
                                      {p.status}
                                      {p.onDutyApplied ? " · OD Marked" : ""}
                                    </Badge>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}

      <Dialog
        open={sessionDialogOpen}
        onOpenChange={(open) => {
          setSessionDialogOpen(open);
          if (!open) setEditingSessionId(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingSessionId ? "Edit Practice Session" : "Create Practice Session"}</DialogTitle>
            <DialogDescription>Students assigned here receive WhatsApp alerts 20 minutes before start.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Session Name</Label>
              <Input
                placeholder="e.g. Morning or Evening"
                value={sessionForm.name}
                onChange={(e) => setSessionForm((p) => ({ ...p, name: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Start Time (24h)</Label>
                <Input
                  type="time"
                  value={sessionForm.startTime}
                  onChange={(e) => setSessionForm((p) => ({ ...p, startTime: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label>End Time (24h)</Label>
                <Input
                  type="time"
                  value={sessionForm.endTime}
                  onChange={(e) => setSessionForm((p) => ({ ...p, endTime: e.target.value }))}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Active Days</Label>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((w) => {
                  const checked = sessionForm.daysOfWeek.includes(w.val);
                  return (
                    <button
                      key={w.val}
                      type="button"
                      onClick={() =>
                        setSessionForm((p) => ({
                          ...p,
                          daysOfWeek: checked
                            ? p.daysOfWeek.filter((d) => d !== w.val)
                            : [...p.daysOfWeek, w.val],
                        }))
                      }
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                        checked
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-200 bg-white text-slate-700"
                      }`}
                    >
                      {w.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSessionDialogOpen(false)}>
              Cancel
            </Button>
            <Button disabled={savingSession} onClick={() => void handleSaveSession()}>
              {savingSession ? "Saving..." : editingSessionId ? "Save Changes" : "Create Session"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={eventDialogOpen} onOpenChange={setEventDialogOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create Sports Event & Budget</DialogTitle>
            <DialogDescription>
              Submit event details, two-row budget (Students Affording & College Affording), and participating students.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <Label>Event Title</Label>
                <Input
                  placeholder="e.g. Inter-Collegiate Tournament"
                  value={eventForm.title}
                  onChange={(e) => setEventForm((p) => ({ ...p, title: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label>From Date</Label>
                <Input
                  type="date"
                  value={eventForm.fromDate} max={eventForm.toDate || undefined}
                  onChange={(e) => setEventForm((p) => ({ ...p, fromDate: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label>To Date</Label>
                <Input
                  type="date"
                  value={eventForm.toDate} min={eventForm.fromDate || undefined}
                  onChange={(e) => setEventForm((p) => ({ ...p, toDate: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label>Venue</Label>
                <Input
                  value={eventForm.venue}
                  onChange={(e) => setEventForm((p) => ({ ...p, venue: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label>Notes (optional)</Label>
                <Input
                  value={eventForm.description}
                  onChange={(e) => setEventForm((p) => ({ ...p, description: e.target.value }))}
                />
              </div>
            </div>

            <div className="space-y-2 rounded-md border border-slate-200 p-3">
              <Label className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Event Budget (VP Approval Only)
              </Label>
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="flex items-center text-sm font-medium">1. Students Affording</div>
                <Input
                  type="number"
                  min="0"
                  placeholder="Amount (Rs.)"
                  value={eventForm.studentsAmount}
                  onChange={(e) => setEventForm((p) => ({ ...p, studentsAmount: e.target.value }))}
                />
                <Input
                  placeholder="Remarks"
                  value={eventForm.studentsRemarks}
                  onChange={(e) => setEventForm((p) => ({ ...p, studentsRemarks: e.target.value }))}
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="flex items-center text-sm font-medium">2. College Affording</div>
                <Input
                  type="number"
                  min="0"
                  placeholder="Amount (Rs.)"
                  value={eventForm.collegeAmount}
                  onChange={(e) => setEventForm((p) => ({ ...p, collegeAmount: e.target.value }))}
                />
                <Input
                  placeholder="Remarks"
                  value={eventForm.collegeRemarks}
                  onChange={(e) => setEventForm((p) => ({ ...p, collegeRemarks: e.target.value }))}
                />
              </div>
              <p className="text-right text-xs font-semibold text-slate-700">Total: Rs. {totalBudget}</p>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Assign Enrolled Students ({selectedParticipantKeys.size} selected)
              </Label>
              {gameEnrollments.length === 0 ? (
                <p className="text-xs text-slate-500">Enroll students in the Students tab first.</p>
              ) : (
                <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-md border border-slate-200 p-2">
                  {gameEnrollments.map((enr) => {
                    const key = `${enr.collegeId}::${enr.studentId}`;
                    const checked = selectedParticipantKeys.has(key);
                    return (
                      <label
                        key={enr.id}
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedParticipantKeys((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(key);
                              else next.delete(key);
                              return next;
                            })
                          }
                        />
                        <span className="font-medium">{enr.rollNumber}</span>
                        <span>{enr.studentName}</span>
                        <span className="text-slate-500">
                          ({enr.collegeName} · {enr.department} Y{enr.year}-{enr.sectionName})
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEventDialogOpen(false)}>
              Cancel
            </Button>
            <Button disabled={savingEvent} onClick={() => void handleCreateEvent()}>
              {savingEvent ? "Submitting..." : "Submit Event & Requests"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

