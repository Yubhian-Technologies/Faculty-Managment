import { formatShortCourseName, toRoman } from "@/lib/academic/format";

// Display wording of the Principal / VP / College Admin Students page (table, cards, export). Nothing stored changes.

/** The admission categories the page always shows, in order. */
export const ADMISSION_CATEGORIES = ["CAT-A(FR)", "CAT-A(NFR)", "CAT-B", "Spot Admission", "Lateral Entry"] as const;

/** Semester within the year of study: stored numbers may run across the course (III year = 5 / 6), shown as I / II. */
export const semesterOfYear = (semester: number) => ((semester - 1) % 2) + 1;

/**
 * A stored Admission Type in the page's wording: Convenor (also CONVENER, CONV) = CAT-A(FR), Direct = CAT-A(NFR),
 * Management (also MGMT, BCAT = "B Category", CAT-B) = CAT-B, SPOT = Spot Admission, Lateral = Lateral Entry. Anything else keeps its own name, one spelling each.
 */
export function admissionCategoryLabel(value: unknown): string {
  const raw = String(value ?? "").trim();
  const t = raw.toUpperCase().replace(/\s+/g, " ");
  if (!t) return "";
  if (/^CAT[- ]?A ?\(?NFR\)?$/.test(t)) return "CAT-A(NFR)";
  if (t.startsWith("CONV") || /^CAT[- ]?A ?\(?FR\)?$/.test(t)) return "CAT-A(FR)";
  if (t === "DIRECT") return "CAT-A(NFR)";
  // Every Management-quota spelling: MANAGEMENT / MANAGEMENT QUOTA, MGMT, MGT, MQ, M (VWU's own one-letter code), BCAT / B CATEGORY / B-CAT, CAT-B / CAT B / CATEGORY B (with or without "MQ").
  if (/^(MANAG|MGMT|MGT\b|B[- ]?CAT|CAT(EGORY)?[- ]?B\b|MQ$|M$)/.test(t)) return "CAT-B";
  if (t.startsWith("SPOT")) return "Spot Admission";
  if (/^(LATERAL( ENTRY)?|LE)$/.test(t)) return "Lateral Entry";
  return raw;
}

const LATERAL = /^\s*(lateral( entry)?|le)\s*$/i;

/**
 * The Admission Type as shown on screen and in exports. A student whose Student Type is Lateral (or whose Admission
 * Type itself says Lateral) shows "Lateral Entry", whatever quota they came in by; everyone else shows the stored
 * Admission Type in the page's wording. Display only - nothing stored changes. "" when there is none.
 */
export function admissionDisplay(s: { studentType?: unknown; admissionType?: unknown }): string {
  if (studentEntryType(s) === "Lateral") return "Lateral Entry";
  const raw = String(s.admissionType ?? "").trim();
  return raw ? admissionCategoryLabel(raw) || raw : "";
}

/** Lateral entry, however it was recorded; everyone else (blank included) is Regular. */
export function studentEntryType(s: { studentType?: unknown; admissionType?: unknown }): "Regular" | "Lateral" {
  return LATERAL.test(String(s.studentType ?? "")) || LATERAL.test(String(s.admissionType ?? "")) ? "Lateral" : "Regular";
}

/**
 * Course, Department, Section and Current year of Study in one short value: "III B.Tech I Sem · CSE-A" (the semester
 * is left out when none is known). A section name
 * that carries no branch ("A") gets the department code in front; with no section the department code stands alone.
 */
export function courseYearLabel(
  s: { course?: unknown; department?: string; section?: string; year?: unknown; semesterOfYear?: number },
  departments: { name: string; code?: string }[]
): string {
  const head = [toRoman(Number(s.year) || null), formatShortCourseName(String(s.course ?? "")), s.semesterOfYear ? `${toRoman(s.semesterOfYear)} Sem` : ""].filter(Boolean).join(" ");
  const department = s.department?.trim() ?? "";
  const short = departments.find((d) => d.name === department)?.code?.trim() || department;
  const section = s.section?.trim() ?? "";
  const branch = !section ? short : /[a-z]{2}/i.test(section) ? section : [short, section].filter(Boolean).join("-");
  return [head, branch].filter(Boolean).join(" · ");
}
