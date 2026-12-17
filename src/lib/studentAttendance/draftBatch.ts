/**
 * True when a saved DRAFT was opened for another lab batch than the one in force now (the class in-charge changed which
 * batch a lab takes after the faculty opened it): its student list is the wrong half of the section. Submitted
 * sessions are history and never count. A draft with no batch label and no batch now (an ordinary period) is fine.
 */
export function draftIsForOtherBatch(stored: { status?: string; labBatch?: string | null } | null | undefined, nowBatch: string | null | undefined): boolean {
  return !!stored && stored.status === "DRAFT" && (stored.labBatch ?? null) !== (nowBatch ?? null);
}
