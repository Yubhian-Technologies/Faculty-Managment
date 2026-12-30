// Where one hiring post stands, for the HOD's screens: the stage, who it is waiting on, what that means and the HOD's
// next action. One place, so the pipeline and the interview page can never disagree.
import type { BatchPhase, HiringBatch, VacancyRequest } from "@/types";

export const POST_STAGES = ["Request", "Candidates", "Interview", "Decision", "Onboarding"] as const;
export type WaitingOn = "You" | "Principal" | "Candidates" | "College Office" | "Nobody";

export interface PostStatus {
  /** 1-5, an index into POST_STAGES. */
  stage: 1 | 2 | 3 | 4 | 5;
  waitingOn: WaitingOn;
  message: string;
  action?: { label: string; href: string };
}

export interface PostCandidate {
  id: string;
  isShortlisted: boolean;
  status: string;
  bioDataSubmitted?: boolean;
  offerDeclined?: boolean;
}

/** Online interviews and supporting staff posts run no demo class (mirrors the server's rule). */
export function skipsDemo(post: { hiringMode?: string; positionCategory?: string }): boolean {
  return post.hiringMode === "ONLINE" || post.positionCategory === "SUPPORTING_STAFF";
}

export function postTypeLabel(post: { hiringMode?: string; positionCategory?: string }): string {
  return `${post.hiringMode === "ONLINE" ? "Online" : "Offline"} · ${post.positionCategory === "SUPPORTING_STAFF" ? "Supporting Staff" : "Teaching"}`;
}

export function postStatus(input: {
  vacancy: Pick<VacancyRequest, "id" | "status" | "requiredCount">;
  batch: (Pick<HiringBatch, "id" | "currentPhase" | "hiringMode" | "positionCategory"> & { status?: string; applicationIds?: string[] }) | null;
  candidates?: PostCandidate[];
  /** The least advanced hire's onboarding step, once the Principal has decided. */
  onboarding?: string;
}): PostStatus {
  const { vacancy, candidates = [], onboarding } = input;
  // A rejected interview plan leaves the post free for a new one.
  const batch = input.batch?.status === "REJECTED" ? null : input.batch;

  if (vacancy.status === "REJECTED") return { stage: 1, waitingOn: "Nobody", message: "The Principal rejected this request." };
  if (vacancy.status !== "APPROVED") return { stage: 1, waitingOn: "Principal", message: "Waiting for the request to be approved." };

  const shortlistedFree = candidates.some((c) => c.isShortlisted && c.status !== "APPROVED" && c.status !== "REJECTED");
  const schedule = { label: "Schedule Interview", href: `/hod/batches/new?vacancyId=${vacancy.id}` };
  const add = { label: "Add Candidate", href: `/hod/candidates/new?vacancyId=${vacancy.id}` };

  if (!batch) {
    if (shortlistedFree) return { stage: 2, waitingOn: "You", message: "Candidates are shortlisted. Schedule the interview.", action: schedule };
    if (candidates.length > 0) {
      return { stage: 2, waitingOn: "You", message: "Shortlist the candidates to interview.", action: { label: "Shortlist Candidates", href: `/hod/shortlist/${vacancy.id}` } };
    }
    return { stage: 2, waitingOn: "You", message: "Add candidates to this post.", action: add };
  }

  const page = `/hod/batches/${batch.id}`;
  const pending = candidates.filter((c) => (batch.applicationIds ?? []).includes(c.id) && !c.bioDataSubmitted).length;
  const byPhase: Record<BatchPhase, PostStatus> = {
    PRINCIPAL_REVIEW: { stage: 3, waitingOn: "Principal", message: "Waiting for the interview plan to be approved." },
    HOD_FINAL_SETUP: {
      stage: 3, waitingOn: "You",
      message: batch.hiringMode === "ONLINE" ? "Add the meeting link and required documents." : skipsDemo(batch) ? "Set the interview venue." : "Set the venue, demo room and coordinator.",
      action: { label: "Complete Setup", href: page },
    },
    INTERVIEW_READY: pending > 0
      ? { stage: 3, waitingOn: "Candidates", message: `${pending} candidate${pending === 1 ? " has" : "s have"} not submitted bio-data.`, action: { label: "Send Call Letters", href: `${page}#call-letters` } }
      : {
          stage: 3, waitingOn: "You", message: "Mark candidates arrived, then start the interview.",
          action: { label: "Open Interview", href: page },
        },
    IN_PROGRESS: { stage: 3, waitingOn: "You", message: "Open scoring for the panel.", action: { label: "Open Panel Scoring", href: page } },
    PANEL_INTERVIEW: { stage: 3, waitingOn: "You", message: "The panel is scoring. Submit to the Principal when all scores are in.", action: { label: "Review Scores", href: page } },
    PRINCIPAL_FINAL_REVIEW: { stage: 4, waitingOn: "Principal", message: "Waiting for the hiring decision." },
    COMPLETED: { stage: 5, waitingOn: "College Office", message: onboarding ?? "The decision is made. The College Office handles onboarding." },
  };
  const status = byPhase[batch.currentPhase];

  // A declined offer reopens the post: give the HOD the way back to filling it.
  if (batch.currentPhase === "COMPLETED" && vacancy.requiredCount > 0 && candidates.some((c) => c.offerDeclined)) {
    return { stage: 2, waitingOn: "You", message: "An offer was declined and the post is open again.", action: shortlistedFree ? schedule : add };
  }
  return status;
}

/** postStatus for a hiring request, picked out of the college's interview and application lists. */
export function statusForVacancy(
  vacancy: Parameters<typeof postStatus>[0]["vacancy"],
  batches: (NonNullable<Parameters<typeof postStatus>[0]["batch"]> & { vacancyId: string })[],
  applications: { id: string; vacancyRequestId: string; isShortlisted: boolean; status: string; offerDeclinedAt?: unknown }[],
  bioDataByApplication: Record<string, boolean | undefined> = {},
): PostStatus {
  return postStatus({
    vacancy,
    batch: batches.find((b) => b.vacancyId === vacancy.id && b.status !== "REJECTED") ?? null,
    candidates: applications
      .filter((a) => a.vacancyRequestId === vacancy.id)
      .map((a) => ({ id: a.id, isShortlisted: a.isShortlisted, status: a.status, bioDataSubmitted: bioDataByApplication[a.id], offerDeclined: !!a.offerDeclinedAt })),
  });
}
