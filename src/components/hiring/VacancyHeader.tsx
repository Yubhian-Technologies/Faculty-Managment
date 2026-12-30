"use client";

import { useEffect, useState } from "react";
import { PostHeader } from "@/components/hiring/PostHeader";
import { postTypeLabel, statusForVacancy, type PostStatus } from "@/lib/hiring/postStatus";
import type { CandidateApplication, HiringBatch, VacancyRequest } from "@/types";

/**
 * The post header for a screen that only knows the hiring request's id. `refresh` reloads it after the screen changes
 * something. Renders nothing if the request cannot be read: the screen below still works.
 */
export function VacancyHeader({ vacancyId, refresh = 0, showAction = true }: { vacancyId: string; refresh?: number; showAction?: boolean }) {
  const [post, setPost] = useState<{ vacancy: VacancyRequest; status: PostStatus } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [v, b, a] = await Promise.all([
          fetch("/api/college/vacancy-requests").then((r) => r.json() as Promise<{ vacancyRequests?: VacancyRequest[] }>),
          fetch("/api/college/hiring-batches").then((r) => r.json() as Promise<{ batches?: HiringBatch[] }>),
          fetch("/api/college/candidate-applications").then((r) => r.json() as Promise<{ applications?: CandidateApplication[] }>),
        ]);
        const vacancy = v.vacancyRequests?.find((x) => x.id === vacancyId);
        if (!cancelled) setPost(vacancy ? { vacancy, status: statusForVacancy(vacancy, b.batches ?? [], a.applications ?? []) } : null);
      } catch {
        if (!cancelled) setPost(null);
      }
    })();
    return () => { cancelled = true; };
  }, [vacancyId, refresh]);

  if (!post || post.vacancy.id !== vacancyId) return null;
  const { vacancy, status } = post;
  return (
    <PostHeader
      title={vacancy.position}
      meta={`${vacancy.department} · ${vacancy.requiredCount} post${vacancy.requiredCount !== 1 ? "s" : ""} open`}
      type={postTypeLabel(vacancy)}
      status={status}
      showAction={showAction}
    />
  );
}
