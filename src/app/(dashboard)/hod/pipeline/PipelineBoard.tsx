"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Plus,
  ChevronDown,
  ChevronUp,
  GitBranch,
  XCircle,
  UserCheck,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PostHeader } from "@/components/hiring/PostHeader";
import { postStatus, postTypeLabel } from "@/lib/hiring/postStatus";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { AddFromPoolDialog } from "@/components/hiring/AddFromPoolDialog";
import { getDetailedHiringStatus, getApprovedDetailedStatuses, getOnboardingSummary, isHiringClosed, DETAILED_HIRING_STATUS_LABELS, offerStatusByCandidateId } from "@/lib/hiringPipeline";
import { formatDate, toDate } from "@/lib/utils";
import { toast } from "@/hooks/useToast";
import type { VacancyRequest, Candidate, CandidateApplication, CandidateStatus, CandidateStage, HiringBatch, OfferLetter, FacultyAccountRequestStatus } from "@/types";

// ─── Types ────────────────────────────────────────────────────────────────────

// Joined view: application (per-hiring-request pipeline state) + candidate
// (person) fields. `id` is the applicationId; `candidateId` is the real
// Candidate id (used wherever offer/appointment letters key by candidate).
type PipelineCandidateView = {
  id: string;
  candidateId: string;
  name: string;
  email: string;
  isShortlisted: boolean;
  bioDataSubmitted?: boolean;
  status: CandidateStatus;
  currentStage: CandidateStage;
  notifiedPrincipalDocsReady?: boolean;
  joiningLetterUrl?: string;
};

type PipelineEntry = {
  vacancy: VacancyRequest;
  candidates: PipelineCandidateView[];
  batch: HiringBatch | null;
};

type OfferStatus = "SENT" | "ACCEPTED" | "REJECTED";

// ─── Pipeline Card ────────────────────────────────────────────────────────────

function PipelineCard({
  entry,
  offerStatusByCandidate,
  appointmentCandidateIds,
  accountRequestStatusByCandidate,
  onDeleted,
  onChanged,
}: {
  entry: PipelineEntry;
  offerStatusByCandidate: Record<string, OfferStatus>;
  appointmentCandidateIds: Set<string>;
  accountRequestStatusByCandidate: Record<string, FacultyAccountRequestStatus>;
  onDeleted: (vacancyId: string) => void;
  onChanged: () => void;
}) {
  const { vacancy, candidates, batch } = entry;
  const [expanded, setExpanded] = useState(false);
  const [poolOpen, setPoolOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  async function handleDelete() {
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/college/vacancy-requests/${vacancy.id}`, { method: "DELETE" });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to delete");
      toast({ variant: "success", title: "Hiring request deleted" });
      setDeleteConfirmOpen(false);
      onDeleted(vacancy.id);
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to delete", description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsDeleting(false);
    }
  }

  const status = postStatus({
    vacancy,
    batch,
    candidates: candidates.map((c) => ({ ...c, offerDeclined: offerStatusByCandidate[c.candidateId] === "REJECTED" })),
    onboarding: batch?.currentPhase === "COMPLETED"
      ? getOnboardingSummary(getApprovedDetailedStatuses(candidates, batch.currentPhase, offerStatusByCandidate, appointmentCandidateIds, accountRequestStatusByCandidate))
      : undefined,
  });
  const collecting = vacancy.status === "APPROVED" && !batch;
  // The server deletes only a request nothing has been attached to.
  const deletable = !batch && candidates.length === 0;

  return (
    <PostHeader
      title={vacancy.position}
      meta={`${vacancy.department} · ${vacancy.requiredCount} post${vacancy.requiredCount !== 1 ? "s" : ""} open · Raised ${formatDate(vacancy.createdAt)}`}
      type={postTypeLabel(vacancy)}
      status={status}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-t p-4 sm:px-6">
        <div className="flex flex-wrap items-center gap-2">
          {collecting && status.action?.label !== "Add Candidate" && (
            <Button size="sm" variant="outline" asChild>
              <Link href={`/hod/candidates/new?vacancyId=${vacancy.id}`}><Plus className="mr-1 size-4" />Add Candidate</Link>
            </Button>
          )}
          {collecting && (
            <Button size="sm" variant="outline" onClick={() => setPoolOpen(true)}>
              <UserCheck className="mr-1 size-4" />Add From Pool
            </Button>
          )}
          {batch && (
            <Button size="sm" variant="outline" asChild>
              <Link href={`/hod/batches/${batch.id}`}>View Interview</Link>
            </Button>
          )}
          {deletable && (
            <Button size="sm" variant="ghost" loading={isDeleting} onClick={() => setDeleteConfirmOpen(true)} className="text-destructive hover:text-destructive">
              <Trash2 className="mr-1 size-4" />Delete
            </Button>
          )}
        </div>
        <Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded((e) => !e)}>
          Candidates ({candidates.length})
          {expanded ? <ChevronUp className="ml-1 size-4" /> : <ChevronDown className="ml-1 size-4" />}
        </Button>
      </div>

      {/* Expandable detail panel */}
      {expanded && (
        <div className="border-t bg-muted/20 px-5 py-4 space-y-5">
          <div>
            {candidates.length === 0 ? (
              <p className="text-sm text-muted-foreground italic">No candidates are linked to this request yet.</p>
            ) : (
              <div className="space-y-1.5">
                {candidates.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between rounded-lg bg-background border px-3 py-2 text-sm"
                  >
                    <div className="min-w-0">
                      <span className="font-medium">{c.name}</span>
                      <span className="text-muted-foreground text-xs ml-2 truncate">{c.email}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {c.isShortlisted ? (
                        <Badge variant="default" className="text-xs py-0 px-1.5">
                          <UserCheck className="h-3 w-3 mr-0.5" /> Shortlisted
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="text-xs py-0 px-1.5">Added</Badge>
                      )}
                      {(batch?.applicationIds ?? []).includes(c.id) && !c.bioDataSubmitted && (
                        <Badge variant="secondary" className="text-xs py-0 px-1.5 text-foreground bg-muted">
                          Bio Data Pending
                        </Badge>
                      )}
                      {(() => {
                        const detailedStatus = getDetailedHiringStatus({
                          applicationStatus: c.status,
                          currentStage: c.currentStage,
                          batchPhase: batch?.currentPhase,
                          notifiedPrincipalDocsReady: c.notifiedPrincipalDocsReady,
                          joiningLetterUrl: c.joiningLetterUrl,
                          offerStatus: offerStatusByCandidate[c.candidateId],
                          appointmentLetterExists: appointmentCandidateIds.has(c.candidateId),
                          accountRequestStatus: accountRequestStatusByCandidate[c.candidateId],
                        });
                        return detailedStatus ? (
                          <Badge variant="outline" className="text-xs py-0 px-1.5 text-foreground border-border bg-muted">
                            {DETAILED_HIRING_STATUS_LABELS[detailedStatus]}
                          </Badge>
                        ) : null;
                      })()}
                      {c.status === "REJECTED" && (
                        <Badge variant="outline" className="text-xs py-0 px-1.5 text-destructive border-destructive/20 bg-destructive/10">
                          Rejected
                        </Badge>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Rejection note */}
          {vacancy.status === "REJECTED" && vacancy.principalResponse?.reason && (
            <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 flex items-start gap-2 text-sm">
              <XCircle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-destructive">Rejection Reason</p>
                <p className="text-destructive">{vacancy.principalResponse.reason}</p>
              </div>
            </div>
          )}
        </div>
      )}

      <AddFromPoolDialog vacancyId={vacancy.id} position={vacancy.position} open={poolOpen} onOpenChange={setPoolOpen} onAttached={onChanged} />
      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title={`Delete the hiring request for ${vacancy.position}?`}
        description="This cannot be undone."
        confirmLabel="Delete"
        variant="destructive"
        onConfirm={() => void handleDelete()}
        loading={isDeleting}
      />
    </PostHeader>
  );
}

// ─── Board ────────────────────────────────────────────────────────────────────

export function PipelineBoard({ scope }: { scope: "active" | "closed" }) {
  const [entries, setEntries] = useState<PipelineEntry[]>([]);
  const [offerStatusByCandidate, setOfferStatusByCandidate] = useState<Record<string, OfferStatus>>({});
  const [appointmentCandidateIds, setAppointmentCandidateIds] = useState<Set<string>>(new Set());
  const [accountRequestStatusByCandidate, setAccountRequestStatusByCandidate] = useState<Record<string, FacultyAccountRequestStatus>>({});
  const [isLoading, setIsLoading] = useState(true);

  function load() {
    void Promise.all([
      fetch("/api/college/vacancy-requests")
        .then((r) => r.json() as Promise<{ vacancyRequests: VacancyRequest[] }>)
        .then((d) => d.vacancyRequests ?? []),
      fetch("/api/college/candidate-applications")
        .then((r) => r.json() as Promise<{ applications: CandidateApplication[] }>)
        .then((d) => d.applications ?? []),
      fetch("/api/college/candidates")
        .then((r) => r.json() as Promise<{ candidates: Candidate[] }>)
        .then((d) => d.candidates ?? []),
      fetch("/api/college/hiring-batches")
        .then((r) => r.json() as Promise<{ batches: HiringBatch[] }>)
        .then((d) => d.batches ?? []),
      fetch("/api/college/offer-letters")
        .then((r) => r.json() as Promise<{ letters: OfferLetter[] }>)
        .then((d) => d.letters ?? []),
      fetch("/api/college/appointment-letters")
        .then((r) => r.json() as Promise<{ letters: { candidateId: string }[] }>)
        .then((d) => d.letters ?? [])
        .catch(() => []),
      fetch("/api/college/faculty-account-requests")
        .then((r) => r.json() as Promise<{ requests: { candidateId: string; status: FacultyAccountRequestStatus }[] }>)
        .then((d) => d.requests ?? [])
        .catch(() => []),
    ])
      .then(([vacancies, applications, candidates, batches, letters, appointmentLetters, accountRequests]) => {
        setOfferStatusByCandidate(offerStatusByCandidateId(letters));
        setAppointmentCandidateIds(new Set(appointmentLetters.map((l) => l.candidateId)));
        setAccountRequestStatusByCandidate(
          Object.fromEntries(accountRequests.map((r) => [r.candidateId, r.status]))
        );

        const candidateMap = new Map(candidates.map((c) => [c.id, c]));
        const viewsByVacancy = new Map<string, PipelineCandidateView[]>();
        for (const a of applications) {
          const person = candidateMap.get(a.candidateId);
          const view: PipelineCandidateView = {
            id: a.id,
            candidateId: a.candidateId,
            name: person?.name ?? "Unknown",
            email: person?.email ?? "",
            isShortlisted: a.isShortlisted,
            bioDataSubmitted: person?.bioDataSubmitted,
            status: a.status,
            currentStage: a.currentStage,
            notifiedPrincipalDocsReady: !!a.documentVerification?.notifiedPrincipalAt,
            joiningLetterUrl: a.joiningLetterUrl,
          };
          const list = viewsByVacancy.get(a.vacancyRequestId);
          if (list) list.push(view);
          else viewsByVacancy.set(a.vacancyRequestId, [view]);
        }
        const built: PipelineEntry[] = vacancies.map((v) => ({
          vacancy: v,
          candidates: viewsByVacancy.get(v.id) ?? [],
          // A rejected proposal shouldn't block the HOD from starting a fresh
          // interview session for the same vacancy - treat it as no batch yet.
          batch: batches.find((b) => b.vacancyId === v.id && b.status !== "REJECTED") ?? null,
        }));
        built.sort(
          (a, b) => (toDate(b.vacancy.createdAt)?.getTime() ?? 0) - (toDate(a.vacancy.createdAt)?.getTime() ?? 0)
        );
        setEntries(built);
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load hiring pipeline" }))
      .finally(() => setIsLoading(false));
  }

  useEffect(() => {
    load();
    // This is the primary HOD dashboard, likely to stay open longest through a
    // multi-actor pipeline — refetch on refocus so it doesn't go stale.
    function onFocus() { load(); }
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };

  }, []);

  function closedFor(e: PipelineEntry): boolean {
    const approvedCandidateIds = e.candidates
      .filter((c) => c.status === "APPROVED" && c.currentStage === "DECISION")
      .map((c) => c.candidateId);
    return isHiringClosed(e.vacancy.status, e.batch?.currentPhase, approvedCandidateIds, accountRequestStatusByCandidate);
  }
  const visible = entries.filter((e) => (scope === "closed" ? closedFor(e) : !closedFor(e)));

  if (isLoading) {
    return (
      <div className="space-y-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-44 rounded-xl border animate-shimmer" />
        ))}
      </div>
    );
  }

  if (visible.length === 0) {
    return (
      <div className="rounded-xl border border-dashed p-14 text-center">
        <GitBranch className="h-10 w-10 mx-auto text-muted-foreground/30 mb-3" />
        <p className="font-semibold text-muted-foreground">
          {scope === "closed" ? "No past hirings yet" : "No Active Hiring Requests"}
        </p>
        <p className="text-sm text-muted-foreground/60 mt-1">
          {scope === "closed"
            ? "Completed and rejected requests will show up here."
            : "Create a recruitment request to begin the hiring process."}
        </p>
        {scope === "active" && (
          <Button className="mt-4" asChild>
            <Link href="/hod/vacancy/new">Create Hiring Request</Link>
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {visible.map((e) => (
        <PipelineCard
          key={e.vacancy.id}
          entry={e}
          offerStatusByCandidate={offerStatusByCandidate}
          appointmentCandidateIds={appointmentCandidateIds}
          accountRequestStatusByCandidate={accountRequestStatusByCandidate}
          onDeleted={(vacancyId) => setEntries((prev) => prev.filter((entry) => entry.vacancy.id !== vacancyId))}
          onChanged={load}
        />
      ))}
    </div>
  );
}
