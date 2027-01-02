// Official documents (Circular / Notice / Letter) - DATA SHAPES ONLY, no logic.
// One Firestore doc per document at colleges/{collegeId}/officialDocuments/{id}.
// The College Office composes it from ordered blocks on a fixed letterhead, the Principal approves it, and it is
// delivered in-app to the people its recipient specs resolve to.

export type DocumentKind = "CIRCULAR" | "NOTICE" | "LETTER" | "OTHER";
export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  CIRCULAR: "Circular",
  NOTICE: "Notice",
  LETTER: "Letter",
  OTHER: "Other",
};

/** The name people see for a document: the typed name for an Other document, else the kind's own. */
export const kindName = (d: { kind: DocumentKind; kindLabel?: string }) => (d.kind === "OTHER" ? d.kindLabel?.trim() || "Other" : DOCUMENT_KIND_LABELS[d.kind]);

export type DocumentStatus = "DRAFT" | "PENDING_APPROVAL" | "RETURNED" | "APPROVED" | "PUBLISHED" | "WITHDRAWN";
export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  DRAFT: "Draft",
  PENDING_APPROVAL: "Waiting for Approval",
  RETURNED: "Returned",
  APPROVED: "Approved",
  PUBLISHED: "Published",
  WITHDRAWN: "Withdrawn",
};

// ─── Body blocks (the same for all three kinds) ─────────────────────────────
export type DocumentBlock =
  | { id: string; type: "heading"; text: string; level: 1 | 2 | 3; align?: "left" | "center" }
  | { id: string; type: "paragraph"; text: string; align?: "left" | "center" }
  | { id: string; type: "bullets"; items: string[]; ordered?: boolean }
  | { id: string; type: "table"; rows: string[][]; headerRow: boolean }
  | { id: string; type: "image"; url: string; caption?: string; widthPercent: number };

export type DocumentBlockType = DocumentBlock["type"];

// ─── Recipients ─────────────────────────────────────────────────────────────
export type ResidenceFilter = "ALL" | "HOSTELLER" | "DAY_SCHOLAR";
export type FacultyKind = "NONE" | "ALL" | "TEACHING" | "SUPPORTING";
export type SupportingCategoryFilter = "ALL" | "TECHNICAL" | "NON_TECHNICAL";

export interface StudentRecipients {
  enabled: boolean;
  departments: string[]; // department NAMES, [] = every department
  years: number[]; // [] = every year
  courses: string[]; // course names, [] = every course
  residence: ResidenceFilter;
}

export interface StaffRecipients {
  kind: FacultyKind;
  // Teaching staff: which roles (HOD, Principal, Faculty ...). [] = every teaching role.
  teachingRoles: string[];
  // Supporting staff: technical / non-technical.
  supportingCategory: SupportingCategoryFilter;
  departments: string[]; // [] = every department
}

export type RecipientLayout = "INLINE" | "STACKED";

export interface RecipientSpec {
  // Whole roles picked from the college's role list (any role, e.g. EXAM_CELL, LIBRARY).
  roles: string[];
  students: StudentRecipients;
  staff: StaffRecipients;
  // Officials with no login, printed as typed ("Registrar", "Dean R&D").
  extraLabels: string[];
  // How the names print: one after another with " / " (default) or one below the other.
  layout?: RecipientLayout;
  // Printed entries that continue the line above with " / ". Missing = follow `layout` for every entry.
  joined?: string[];
  // The order the entries print in, as chosen by the Office. Entries not listed follow in their natural order.
  order?: string[];
}

export interface LetterFields {
  from: string; // multi-line
  to: string; // multi-line
  through: string; // optional
  salutation: string; // "Respected Sir,"
  subject: string;
  closing: string; // "Thanking you, Sir."
  regards: string; // "With regards,"
}

export interface DocumentSignatory {
  name: string;
  designation: string;
}

export interface DocumentHistoryEntry {
  at: Date | string;
  byUid: string;
  byName: string;
  action: "CREATED" | "EDITED" | "SUBMITTED" | "WITHDRAWN_FROM_APPROVAL" | "APPROVED" | "RETURNED" | "PUBLISHED" | "WITHDRAWN";
  remarks?: string;
}

export interface OfficialDocument {
  id: string;
  collegeId: string;
  kind: DocumentKind;
  kindLabel?: string; // Other only: the document type the College Office typed (Memorandum, Office Order ...)
  status: DocumentStatus;
  title: string; // Circular / Notice: the heading under the letterhead. Letter: the internal title shown in lists.
  authorRole?: "COLLEGE_OFFICE" | "EXAM_CELL" | "HOD" | "LIBRARY"; // who writes it; missing = the College Office (older documents)
  authorDepartment?: string; // HOD documents: the department they were written for
  senderPost?: string; // the seat title the sender holds (Vice Chancellor, Pro Vice Chancellor, Registrar ...); missing = the role's own name
  senderRole?: string; // the College Leadership role the document is sent by; that role approves, may edit while it waits, and may publish
  senderEdit?: { at: Date | string; byName: string; changes: string[] } | null; // the sender's latest change while it waited, for the office to see
  source?: string; // Reference / Source: where the instruction came from (government, university, management ...); required to send for approval
  refNo: string; // "" until published, then the college's own series
  date: string; // YYYY-MM-DD, the date printed on the document
  blocks: DocumentBlock[];
  letter?: LetterFields;
  signatory: DocumentSignatory;
  to: RecipientSpec;
  copyTo: RecipientSpec;
  // What the printed To / Copy To lines say - worked out when saved so a print never depends on a later lookup.
  toLabels: string[];
  copyToLabels: string[];
  version: number; // optimistic concurrency, 409 when stale
  createdBy: string;
  createdByName: string;
  decidedBy?: string;
  decidedByName?: string;
  decidedAt?: Date | string | null;
  decisionRemarks?: string;
  withdrawnReason?: string; // why a published document was withdrawn
  copyOf?: string; // the document this one corrects (a corrected copy of a published or withdrawn one)
  publishedAt?: Date | string | null;
  publishedByName?: string;
  recipientCount?: number;
  history: DocumentHistoryEntry[];
  createdAt: Date | string;
  updatedAt: Date | string;
}
