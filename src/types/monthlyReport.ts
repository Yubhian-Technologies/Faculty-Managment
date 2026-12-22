// Monthly Department Report: each HOD fills one report per own department per month
// (a list of points under each section), submits it, and the Principal / VP / College
// Admin view it department-wise or consolidated and download it (PDF / DOCX).
// Sections are the college's own list (Principal / VP), seeded from the college's template.

export interface MonthlyReportSection {
  id: string;
  title: string;
  /** Example sentence shown as the placeholder of a new point. */
  hint?: string;
  /** Removed sections are kept (not shown to HODs) so points already written still print. */
  active: boolean;
}

export type MonthlyReportStatus = "DRAFT" | "SUBMITTED";

/** A point built from an approved record (lib/monthlyReport/auto.ts), read live until submit. */
export interface AutoPoint {
  /** "source:recordId" - stable, so a hidden point stays hidden. */
  key: string;
  sectionId: string;
  source: string;
  text: string;
}

/** An automatic point the HOD left out, with why. */
export interface HiddenPoint {
  key: string;
  text: string;
  reason: string;
}

/** colleges/{c}/monthlyReports/{YYYY-MM}__{departmentId} */
export interface MonthlyReport {
  id: string;
  month: string;
  departmentId: string;
  departmentName: string;
  status: MonthlyReportStatus;
  /** section id -> points the HOD typed, in order. */
  entries: Record<string, string[]>;
  /** Automatic points frozen at submit (section id -> points). Ignored while DRAFT. */
  autoEntries?: Record<string, string[]>;
  hidden?: HiddenPoint[];
  rev: number;
  updatedAt?: string;
  updatedByName?: string;
  submittedAt?: string;
  submittedByName?: string;
  /** Last "Allow Edit" by the Principal / VP (SUBMITTED -> DRAFT). */
  reopenedAt?: string;
  reopenedByName?: string;
  reopenReason?: string;
}
