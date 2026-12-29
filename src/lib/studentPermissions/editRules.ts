import { z } from "zod";
import { dateKey, eventLocationSchema, normalizePeriodsByDate, periodChoice, short } from "./rules";
import type { PermissionPayload, PermissionProof } from "./types";

// Pure rules for changing a request that already exists (an HOD's edit, or the requester's correction). The server side
// (edit.ts) loads what these need and writes the result; nothing here reads or writes anything.

export const editInputSchema = z.object({
  title: short(120).optional(),
  description: short(2000).optional(),
  venue: z.string().trim().max(200).optional(),
  eventLocation: eventLocationSchema.optional(),
  /** "" removes the faculty guide. The name is looked up by the server (edit.ts). */
  guideUid: z.string().trim().max(128).optional(),
  otherCategory: z.string().trim().max(120).optional(),
  fromDate: dateKey.optional(),
  toDate: dateKey.optional(),
  periods: periodChoice.optional(),
  periodsByDate: z.record(dateKey, periodChoice).optional(),
  /** Why it is being changed - kept in the trail. */
  remark: z.string().trim().max(500).optional(),
});
export type EditInput = z.infer<typeof editInputSchema>;

/** Does the edit change which days or periods the request covers? That changes attendance, so it is only allowed before approval. */
export const touchesCoverage = (e: EditInput) => e.fromDate !== undefined || e.toDate !== undefined || e.periods !== undefined || e.periodsByDate !== undefined;
export const touchesText = (e: EditInput) => e.title !== undefined || e.description !== undefined || e.venue !== undefined || e.otherCategory !== undefined
  || e.eventLocation !== undefined || e.guideUid !== undefined;

export interface MergedEdit { payload: PermissionPayload; range: { from: string; to: string } }

/**
 * The payload after the edit. `classDays` are the class days of the NEW range (only needed when coverage changes). Returns a
 * message instead when the edit is not a valid request (empty range, no class day).
 */
export function mergeEdit(cur: PermissionPayload, e: EditInput, classDays: readonly string[] | null): MergedEdit | { error: string } {
  const next: PermissionPayload = { ...cur };
  if (e.title !== undefined) next.title = e.title;
  if (e.description !== undefined) next.description = e.description;
  if (e.eventLocation !== undefined) next.eventLocation = e.eventLocation;
  if (e.venue !== undefined) { if (e.venue) next.venue = e.venue; else delete next.venue; }
  if (e.otherCategory !== undefined) {
    if (e.otherCategory) { next.otherCategory = e.otherCategory; next.categoryLabel = e.otherCategory; } else delete next.otherCategory;
  }
  const from = e.fromDate ?? cur.fromDate;
  const to = e.toDate ?? cur.toDate;
  if (touchesCoverage(e)) {
    if (to < from) return { error: "The end date can't be before the start date" };
    if (!classDays || classDays.length === 0) return { error: "There are no class days between those dates" };
    const fallback = e.periods ?? cur.periods;
    // Per-day choices survive only when the dates did not move; a new range starts from the whole-request choice.
    // ... and only when the edit does not set the periods for the whole request, which replaces them.
    const keepPerDay = e.fromDate === undefined && e.toDate === undefined && e.periods === undefined;
    const { periods, periodsByDate } = normalizePeriodsByDate(e.periodsByDate ?? (keepPerDay ? cur.periodsByDate : undefined), classDays, fallback);
    next.fromDate = from; next.toDate = to; next.periods = periods; next.coverageDates = [...classDays];
    if (periodsByDate) next.periodsByDate = periodsByDate; else delete next.periodsByDate;
  }
  return { payload: next, range: { from, to } };
}

/** Documents added later, tagged with who added them. Existing entries are never removed or rewritten. */
export function withDocuments(cur: readonly PermissionProof[], files: readonly { url: string; name: string }[], by: { uid: string; name: string; onBehalf: boolean }, at: string): PermissionProof[] {
  const have = new Set(cur.map((f) => f.url));
  return [...cur, ...files.filter((f) => !have.has(f.url)).map((f) => ({ url: f.url, name: f.name, uploadedBy: by, uploadedAt: at }))];
}

export const MAX_PROOF_FILES = 10;
