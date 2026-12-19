import type { FacultyProfileFields } from "@/types";
import type { ProfileModuleKey } from "@/lib/faculty/profileModules";

// "Add More" appends a row that already carries a default (Type "FDP", Body
// "IEEE", Category "Best Teacher" ...) so a row nobody typed into still looks
// filled in and would be saved as junk. Before a Professional Development save
// every row must hold at least one value the person actually entered - or be
// deleted. Deliberately simple: no per-field rules, just "not completely empty".

export interface BlankEntryHit {
  /** The group's title as printed on the form (also its data-repeat-group key). */
  group: string;
  /** 0-based position in that group. */
  index: number;
  message: string;
}

function isEmptyValue(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === "string") return v.trim() === "";
  if (typeof v === "number") return v === 0 || Number.isNaN(v);
  if (typeof v === "boolean") return !v;
  if (Array.isArray(v)) return v.every(isEmptyValue);
  if (typeof v === "object") return Object.values(v as Record<string, unknown>).every(isEmptyValue);
  return false;
}

/**
 * True when every field except `ignore` is empty. `ignore` lists the defaults a fresh row starts with and values the
 * form fills in by itself (so a person only picking a Type, or the coordinator name copied in on "Conducted", does
 * not count as having filled the row).
 */
export function isBlankEntry(entry: unknown, ignore: readonly string[]): boolean {
  if (!entry || typeof entry !== "object") return true;
  return Object.entries(entry as Record<string, unknown>).every(([k, v]) => ignore.includes(k) || isEmptyValue(v));
}

interface GroupRule {
  key: keyof FacultyProfileFields;
  title: string;
  noun: string;
  ignore: readonly string[];
}

// Titles must match the RepeatingGroup titles in AcademicProfileModuleFields (MentorshipFields).
const MENTORSHIP_GROUPS: GroupRule[] = [
  { key: "newLabsEstablished", title: "New Labs Established", noun: "lab", ignore: [] },
  { key: "academicResponsibilities", title: "Academic Responsibilities", noun: "responsibility", ignore: ["category"] },
  {
    key: "fdpsWorkshopsMoocsCertifications", title: "FDPs, Workshops, MOOCs & Certifications", noun: "program",
    ignore: ["id", "type", "participatedOrConducted", "nameOfTheFacultyCoordinator", "duration", "totalCount", "isCoConductedCopy", "ownerFacultyId", "ownerFacultyName"],
  },
  { key: "professionalMemberships", title: "Professional Memberships", noun: "membership", ignore: ["body"] },
  { key: "awardsRecognition", title: "Awards & Recognition", noun: "award", ignore: ["category"] },
];

/**
 * The first Professional Development row that is completely empty, or null when every row has something in it.
 * Other modules are not checked.
 */
export function findBlankEntry(moduleKey: ProfileModuleKey | string, academicProfile: Partial<FacultyProfileFields> | undefined): BlankEntryHit | null {
  if (moduleKey !== "mentorship" || !academicProfile) return null;
  for (const g of MENTORSHIP_GROUPS) {
    const list = academicProfile[g.key] as unknown[] | undefined;
    if (!Array.isArray(list)) continue;
    const index = list.findIndex((e) => isBlankEntry(e, g.ignore));
    if (index >= 0) {
      return {
        group: g.title,
        index,
        message: `${g.title}: ${g.noun} #${index + 1} is empty. Fill in at least one field, or remove it with the bin icon.`,
      };
    }
  }
  return null;
}
