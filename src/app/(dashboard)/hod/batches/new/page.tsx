"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuthStore } from "@/store/authStore";
import { useMyDepartments } from "@/hooks/useMyDepartments";
import { toast } from "@/hooks/useToast";
import { ShieldCheck, KeyRound, UserCheck } from "lucide-react";
import { ROLE_LABELS, MEETING_PLATFORM_LABELS } from "@/types";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import type { VacancyRequest, Candidate, CandidateApplication, FMSUser, HiringBatch, MeetingPlatform } from "@/types";

// COLLEGE_ADMIN and DIRECTOR mirror Principal's authority (see UserRole's own
// doc-comment) but keep their real "COLLEGE_ADMIN"/"DIRECTOR" role on their
// own Firestore doc, so they need their own entries here to be locked in as
// default panel members too.
const DEFAULT_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN", "DIRECTOR"] as const;
const SELECTABLE_ROLES = ["HOD", "PANEL_MEMBER"] as const;
const MEETING_PLATFORMS = Object.keys(MEETING_PLATFORM_LABELS) as MeetingPlatform[];

interface FacultyRecord {
  id: string;
  name: string;
  department?: string;
  userUid?: string;
}

export default function NewBatchPage() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const myDepartments = useMyDepartments();
  const searchParams = useSearchParams();
  const prefilledVacancyId = searchParams.get("vacancyId") ?? "";

  const [vacancies, setVacancies] = useState<VacancyRequest[]>([]);
  const [applications, setApplications] = useState<CandidateApplication[]>([]);
  const [candidatesById, setCandidatesById] = useState<Map<string, Candidate>>(new Map());
  // Always-included locked panel members (Principal, VP - fetched)
  const [defaultMembers, setDefaultMembers] = useState<FMSUser[]>([]);
  // Selectable: other HODs + PANEL_MEMBER
  const [staffList, setStaffList] = useState<FMSUser[]>([]);
  // Faculty Details records in this department with no login account yet -
  // shown so it's clear who's missing and why, instead of just vanishing
  const [loginlessFaculty, setLoginlessFaculty] = useState<FacultyRecord[]>([]);

  const [selectedVacancyId, setSelectedVacancyId] = useState("");
  const [selectedApplications, setSelectedApplications] = useState<string[]>([]);
  // selectedPanel includes HOD + all defaults; extras toggled by user
  const [selectedPanel, setSelectedPanel] = useState<string[]>(() =>
    user?.uid ? [user.uid] : []
  );
  const [interviewDate, setInterviewDate] = useState("");
  const [interviewTime, setInterviewTime] = useState("");
  const [meetingPlatform, setMeetingPlatform] = useState<MeetingPlatform | "">("");
  const [meetingLink, setMeetingLink] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    Promise.all([
      fetch("/api/college/vacancy-requests?status=APPROVED")
        .then((r) => r.json() as Promise<{ vacancyRequests: VacancyRequest[] }>)
        .then((d) => d.vacancyRequests ?? []),
      fetch("/api/college/candidate-applications?isShortlisted=true")
        .then((r) => r.json() as Promise<{ applications: CandidateApplication[] }>)
        .then((d) => d.applications ?? []),
      fetch("/api/college/candidates")
        .then((r) => r.json() as Promise<{ candidates: Candidate[] }>)
        .then((d) => d.candidates ?? []),
      fetch("/api/college/users?allDepts=true&includeAll=true")
        .then((r) => r.json() as Promise<{ users: FMSUser[] }>)
        .then((d) => d.users ?? []),
      fetch("/api/college/faculty?availableOnly=true")
        .then((r) => r.json() as Promise<{ faculty: (FacultyRecord & { legalName?: string })[] }>)
        .then((d) => (d.faculty ?? []).map((rec) => ({ ...rec, name: facultyDisplayName(rec) })))
        .catch(() => [] as FacultyRecord[]),
      fetch("/api/college/hiring-batches")
        .then((r) => r.json() as Promise<{ batches: HiringBatch[] }>)
        .then((d) => d.batches ?? [])
        .catch(() => [] as HiringBatch[]),
    ])
      .then(([v, apps, candidates, s, f, batches]) => {
        // A vacancy's own status stays APPROVED forever - whether its hiring
        // has actually finished is tracked on the batch instead, so a past
        // (COMPLETED) hiring must be excluded here explicitly or it stays
        // pickable as if it were still open. Mirrors AttachToVacancyDialog's filter.
        const completedVacancyIds = new Set(
          batches.filter((b) => b.currentPhase === "COMPLETED").map((b) => b.vacancyId)
        );
        const openVacancies = v.filter((vac) => vac.requiredCount > 0 && !completedVacancyIds.has(vac.id));
        setVacancies(openVacancies);
        setApplications(apps);
        setCandidatesById(new Map(candidates.map((c) => [c.id, c])));
        setLoginlessFaculty(f.filter((rec) => !rec.userUid));

        // Auto-select if vacancyId was passed from pipeline
        if (prefilledVacancyId && openVacancies.find((vac) => vac.id === prefilledVacancyId)) {
          setSelectedVacancyId(prefilledVacancyId);
        }

        // Locked defaults: Principal + VP + College Admin (excluding self, though unlikely)
        const defaults = s.filter(
          (u) => u.uid !== user?.uid && (DEFAULT_ROLES as readonly string[]).includes(u.role)
        );
        setDefaultMembers(defaults);

        // Selectable: other HODs + PANEL_MEMBER, same department only (excluding
        // self) - `myDepartments` covers an HOD who heads more than one
        // department (see useMyDepartments).
        setStaffList(
          s.filter(
            (u) =>
              u.uid !== user?.uid &&
              (SELECTABLE_ROLES as readonly string[]).includes(u.role) &&
              myDepartments.includes(u.department ?? "")
          )
        );

        // Build full default uid set: HOD + all Principals + all VPs + all College Admins
        const defaultUids = [
          ...(user?.uid ? [user.uid] : []),
          ...defaults.map((u) => u.uid),
        ];
        setSelectedPanel((prev) => {
          const merged = [...prev];
          for (const uid of defaultUids) {
            if (!merged.includes(uid)) merged.push(uid);
          }
          return merged;
        });
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load data" }));
  }, [user?.uid, myDepartments]);

  // Only the HOD themself must always stay in selectedPanel - Principal/VP/
  // College Admin are pre-checked defaults but can be unchecked like any
  // other member if this batch doesn't need them.
  const lockedUids = new Set(user?.uid ? [user.uid] : []);

  const selectedVacancy = vacancies.find((v) => v.id === selectedVacancyId);
  const filteredApplications = selectedVacancy
    ? applications.filter((a) => !a.batchId && a.vacancyRequestId === selectedVacancyId && a.status !== "REJECTED")
    : [];

  // Every shortlisted candidate for the chosen vacancy is included automatically
  // (shortlisting already is the selection step) - no separate tick-box here.
  useEffect(() => {
    setSelectedApplications(filteredApplications.map((a) => a.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVacancyId, applications]);

  function togglePanel(uid: string) {
    if (lockedUids.has(uid)) return; // cannot deselect locked members
    setSelectedPanel((prev) =>
      prev.includes(uid) ? prev.filter((u) => u !== uid) : [...prev, uid]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedVacancyId) { toast({ variant: "destructive", title: "Select a hiring request" }); return; }
    if (selectedApplications.length === 0) { toast({ variant: "destructive", title: "Select at least one candidate" }); return; }
    if (!interviewDate) { toast({ variant: "destructive", title: "Set an interview date" }); return; }
    if (!interviewTime) { toast({ variant: "destructive", title: "Set an interview time" }); return; }
    if (selectedPanel.length < 2) { toast({ variant: "destructive", title: "Select at least 2 panel members" }); return; }

    const vacancy = vacancies.find((v) => v.id === selectedVacancyId);
    if (!vacancy) { toast({ variant: "destructive", title: "That hiring request is no longer available — refresh and try again" }); return; }
    if (vacancy.hiringMode === "ONLINE" && (!meetingPlatform || !meetingLink.trim())) {
      toast({ variant: "destructive", title: "Select a platform and enter a meeting link" });
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/college/hiring-batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vacancyId: selectedVacancyId,
          department: vacancy.department,
          position: vacancy.position,
          panelMemberUids: selectedPanel,
          applicationIds: selectedApplications,
          interviewDate,
          interviewTime,
          hiringMode: vacancy.hiringMode,
          ...(vacancy.hiringMode === "ONLINE" ? { meetingPlatform, meetingLink: meetingLink.trim() } : {}),
        }),
      });
      const json = await res.json() as { id?: string; error?: string };
      if (!res.ok) {
        toast({ variant: "destructive", title: "Unable to create batch", description: json.error });
        return;
      }
      toast({ variant: "success", title: "Interview panel proposal submitted to Principal" });
      router.push("/hod/batches");
    } catch {
      toast({ variant: "destructive", title: "Network error" });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="New Interview Batch"
        description="Create an interview panel proposal and submit it to the Principal."
      />

      <form onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-2 lg:items-start">
        {/* Vacancy Selection */}
        <Card>
          <CardHeader><CardTitle className="text-base">Step 1: Hiring Request</CardTitle></CardHeader>
          <CardContent>
            {vacancies.length === 0 ? (
              <p className="text-sm text-muted-foreground">No approved hiring requests. A hiring request must be approved first.</p>
            ) : prefilledVacancyId ? (
              // Locked card - came from pipeline; show vacancy details once loaded
              <div className="flex items-center justify-between rounded-md border-2 border-primary bg-primary/10 px-4 py-3">
                {selectedVacancy ? (
                  <div>
                    <p className="text-sm font-semibold text-primary">{selectedVacancy.position}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {selectedVacancy.department} · {selectedVacancy.requiredCount} position{selectedVacancy.requiredCount !== 1 ? "s" : ""}
                    </p>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Loading…</p>
                )}
               
              </div>
            ) : (
              <Select value={selectedVacancyId} onValueChange={setSelectedVacancyId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select an approved hiring request" />
                </SelectTrigger>
                <SelectContent>
                  {vacancies.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.position} - {v.department} ({v.requiredCount} positions)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </CardContent>
        </Card>

        {/* Interview Date & Time */}
        <Card>
          <CardHeader><CardTitle className="text-base">Step 2: Interview Date & Time</CardTitle></CardHeader>
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="interviewDate">Proposed Interview Date *</Label>
                <Input
                  id="interviewDate"
                  type="date"
                  value={interviewDate}
                  min={new Date().toISOString().split("T")[0]}
                  onChange={(e) => setInterviewDate(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="interviewTime">Interview Time *</Label>
                <Input
                  id="interviewTime"
                  type="time"
                  value={interviewTime}
                  onChange={(e) => setInterviewTime(e.target.value)}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Meeting Details - only for an Online hiring request */}
        {selectedVacancy?.hiringMode === "ONLINE" && (
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle className="text-base">Meeting Details</CardTitle></CardHeader>
            <CardContent>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="meetingPlatform">Platform *</Label>
                  <Select value={meetingPlatform} onValueChange={(v) => setMeetingPlatform(v as MeetingPlatform)}>
                    <SelectTrigger id="meetingPlatform">
                      <SelectValue placeholder="Select a platform" />
                    </SelectTrigger>
                    <SelectContent>
                      {MEETING_PLATFORMS.map((p) => (
                        <SelectItem key={p} value={p}>{MEETING_PLATFORM_LABELS[p]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="meetingLink">Meeting Link *</Label>
                  <Input
                    id="meetingLink"
                    type="url"
                    value={meetingLink}
                    onChange={(e) => setMeetingLink(e.target.value)}
                    placeholder="https://meet.google.com/xxx-xxxx-xxx"
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-2">Shared with the Principal for approval and shown to panel members during evaluation.</p>
            </CardContent>
          </Card>
        )}

        {/* Candidate Selection */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">
              Step 3: Shortlisted Candidates
              {selectedApplications.length > 0 && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {selectedApplications.length} included
                </span>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {!selectedVacancyId ? (
              <p className="text-sm text-muted-foreground">Select a hiring request first.</p>
            ) : filteredApplications.length === 0 ? (
              <p className="text-sm text-muted-foreground">No shortlisted candidates without a batch for this hiring request. Link and shortlist candidates first.</p>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-muted-foreground">Every shortlisted candidate for this hiring request is included in the interview session.</p>
                {filteredApplications.map((a) => {
                  const c = candidatesById.get(a.candidateId);
                  return (
                    <div key={a.id} className="flex items-start gap-3 p-3 border rounded-lg bg-muted/20">
                      <UserCheck className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                      <div className="flex-1">
                        <p className="font-medium text-sm">{c?.name ?? "Unknown"}</p>
                        <p className="text-xs text-muted-foreground">{c?.email} · {c?.phone}</p>
                        <p className="text-xs text-muted-foreground">{a.position} · {a.department}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Panel Member Selection */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">
              Step 4: Panel Members
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {selectedPanel.length} member{selectedPanel.length !== 1 ? "s" : ""} selected
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">

            {/* HOD - locked */}
            <DefaultMemberRow
              name={user?.name ?? "You"}
              subtitle={`Head of Department${user?.department ? ` · ${user.department}` : ""}`}
            />

            {/* Principal + VP + College Admin - pre-checked defaults, editable */}
            {defaultMembers.map((m) => (
              <div key={m.uid} className="flex items-center gap-3 p-2.5 border-2 border-primary/30 bg-primary/5 rounded-lg">
                <Checkbox
                  id={`d-${m.uid}`}
                  checked={selectedPanel.includes(m.uid)}
                  onCheckedChange={() => togglePanel(m.uid)}
                />
                <label htmlFor={`d-${m.uid}`} className="flex-1 min-w-0 cursor-pointer">
                  <p className="text-sm font-medium">{m.name}</p>
                  <p className="text-xs text-muted-foreground">{ROLE_LABELS[m.role] ?? m.role}</p>
                </label>
                <span className="text-xs font-semibold bg-primary text-primary-foreground px-2 py-0.5 rounded-full shrink-0">
                  Default
                </span>
              </div>
            ))}

            {/* Divider */}
            {(staffList.length > 0 || loginlessFaculty.length > 0) && (
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide pt-1">
                Additional members (optional)
              </p>
            )}

            {/* Selectable: other HODs + PANEL_MEMBER */}
            {staffList.length === 0 && loginlessFaculty.length === 0 ? (
              <p className="text-sm text-muted-foreground">No additional staff available.</p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {staffList.map((s) => (
                  <div key={s.uid} className="flex items-center gap-3 p-2 border rounded-lg">
                    <Checkbox
                      id={`p-${s.uid}`}
                      checked={selectedPanel.includes(s.uid)}
                      onCheckedChange={() => togglePanel(s.uid)}
                    />
                    <label htmlFor={`p-${s.uid}`} className="flex-1 cursor-pointer">
                      <p className="text-sm font-medium">{s.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {ROLE_LABELS[s.role] ?? s.role}{s.department ? ` · ${s.department}` : ""}
                      </p>
                    </label>
                  </div>
                ))}

                {/* Faculty with no login account yet - shown so it's clear why
                    they can't be picked, instead of silently disappearing */}
                {loginlessFaculty.map((f) => (
                  <div key={`nf-${f.id}`} className="flex items-center gap-3 p-2 border border-dashed rounded-lg opacity-60">
                    <Checkbox id={`nf-${f.id}`} checked={false} disabled />
                    <div className="flex-1">
                      <p className="text-sm font-medium">{f.name}</p>
                      <p className="text-xs text-muted-foreground">
                        Faculty{f.department ? ` · ${f.department}` : ""}
                      </p>
                    </div>
                    <a
                      href={`/hod/faculty/${f.id}/credentials`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 text-xs font-medium text-primary hover:underline shrink-0"
                    >
                      <KeyRound className="h-3 w-3" />
                      Set up login
                    </a>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex justify-end gap-2 lg:col-span-2">
          <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
          <Button type="submit" loading={isSubmitting}>Submit to Principal</Button>
        </div>
      </form>
    </div>
  );
}

function DefaultMemberRow({ name, subtitle }: { name: string; subtitle: string }) {
  return (
    <div className="flex items-center gap-3 p-2.5 border-2 border-primary/30 bg-primary/5 rounded-lg">
      <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium">{name}</p>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </div>
      <span className="text-xs font-semibold bg-primary text-primary-foreground px-2 py-0.5 rounded-full shrink-0">
        Default
      </span>
    </div>
  );
}
