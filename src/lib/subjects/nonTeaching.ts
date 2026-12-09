// Non-teaching subjects (Counselling, Library, Sports, Placement Training ...): a subject whose type is
// NON_TEACHING, or that is ticked "Don't include in teaching load" (isNonTeachingLoad). The Teaching
// Assignments route already treats the two as the same thing (api/college/teaching-assignments).
//
// They are the ONE kind of subject that may share a Subject Code with another subject of the same course +
// regulation (so the same Counselling can sit in any semester, taught by different faculty each time).
// A teaching subject's code stays unique, and a non-teaching subject still may not take a teaching subject's code.

export function isNonTeachingSubject(s: {
  type?: string | null;
  isNonTeachingLoad?: boolean | null;
  excludeFromTeachingLoad?: boolean | null;
}): boolean {
  return s.type === "NON_TEACHING" || s.isNonTeachingLoad === true || s.excludeFromTeachingLoad === true;
}

/** True when `code` may not be given to a subject: another subject holds it and at least one of the two is a teaching subject. */
export function codeBlockedBy(
  mine: { nonTeaching: boolean },
  other: { nonTeaching: boolean },
): boolean {
  return !(mine.nonTeaching && other.nonTeaching);
}
