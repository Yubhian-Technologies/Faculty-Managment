import type { StaffGroup, SupportingStaffCategory } from "@/types/supportingStaff";
import { STAFF_CATEGORY_LABELS, STAFF_GROUP_LABELS } from "@/types/supportingStaff";

// The three Supporting Staff groups.
//   DEPT    - in an academic department; the HOD adds them; they check in and apply for leave.
//   COLLEGE - an office unit (Office, Exam Cell, Library, IQAC, GAD ...); the College Office adds them; they check in.
//   ADMIN   - FM, Warden Office; the College Office adds them and records their attendance and leave.
// The unit itself is the record's `department` (Settings > Office Units), not a separate field.

export interface StaffGroupFields { staffGroup?: string | null; staffCategory?: string | null }

/** A record saved before groups existed keeps its old owner: Technical = the HOD, Non-Technical = the College Office. */
export function staffGroupOf(rec: StaffGroupFields | null | undefined): StaffGroup {
  const g = rec?.staffGroup;
  if (g === "DEPT" || g === "COLLEGE" || g === "ADMIN") return g;
  return rec?.staffCategory === "TECHNICAL" ? "DEPT" : "COLLEGE";
}

const norm = (v: string) => v.toLowerCase().replace(/[^a-z]/g, "");
function matchLabel<K extends string>(raw: string | undefined | null, labels: Record<K, string>): K | undefined {
  const v = norm(raw ?? "");
  if (!v) return undefined;
  return (Object.keys(labels) as K[]).find((k) => norm(k) === v || norm(labels[k]) === v || norm(labels[k]) === `${v}staff`);
}

/** "College", "admin" ... as typed in a sheet; undefined = not one of the groups. */
export const matchStaffGroup = (raw: string | undefined | null) => matchLabel<StaffGroup>(raw, STAFF_GROUP_LABELS);
/** "Technical", "Non-Technical Staff" ... */
export const matchStaffCategory = (raw: string | undefined | null) => matchLabel<SupportingStaffCategory>(raw, STAFF_CATEGORY_LABELS);
