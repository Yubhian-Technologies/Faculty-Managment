import { awardYear } from "@/lib/faculty/awardYear";
import { dateSortKey, sortLatestFirst } from "@/lib/faculty/latestFirst";

// ONE order for the lists on Professional Development & Certifications, used by the edit form, every profile view
// (faculty, HOD, Principal, public), the resume and the Excel / CSV export: dated records newest first, then the
// records with no date in the order they stand. Change it here and everything follows.
type R = { fromDate?: string; fromYear?: number };
type T = { fromDate?: string; toDate?: string; year?: number };
type M = { validFrom?: string; memberSince?: string; sinceMonthYear?: string; sinceYear?: number };
type A = { dateOfAward?: string; year?: number };

export const responsibilityKey = (r: R) => dateSortKey(r.fromDate, r.fromYear);
export const trainingKey = (t: T) => { const f = dateSortKey(t.fromDate, t.year); return f ? `${f}~${dateSortKey(t.toDate) || f}` : ""; };
export const membershipKey = (m: M) => dateSortKey(m.validFrom ?? m.memberSince ?? m.sinceMonthYear, m.sinceYear);
export const awardKey = (a: A) => dateSortKey(a.dateOfAward, awardYear(a as Parameters<typeof awardYear>[0]));

export const sortResponsibilities = <X extends R>(l: readonly X[] | undefined) => sortLatestFirst(l, responsibilityKey);
export const sortTraining = <X extends T>(l: readonly X[] | undefined) => sortLatestFirst(l, trainingKey);
export const sortMemberships = <X extends M>(l: readonly X[] | undefined) => sortLatestFirst(l, membershipKey);
export const sortAwards = <X extends A>(l: readonly X[] | undefined) => sortLatestFirst(l, awardKey);
