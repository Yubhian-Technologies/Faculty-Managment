import { ROLE_LEVEL, type UserRole } from "@/types/core";

// Who may do what with official documents. Role guards live in the routes; these are the lists they pass.

/** Compose, edit, delete, send for approval, publish and withdraw documents: the College Office (a College Admin holds that side too),
 *  the Exam Cell, every HOD and the Library. Each works on its own side's documents only (see `isAuthorOf`); one flow for all. */
export const DOCUMENT_AUTHOR_ROLES = ["COLLEGE_OFFICE", "EXAM_CELL", "HOD", "LIBRARY"];

export type DocumentAuthorRole = "COLLEGE_OFFICE" | "EXAM_CELL" | "HOD" | "LIBRARY";

/** The side a person writes documents for, from the roles they hold (the College Office first, then the Exam Cell, then HOD, then the Library). */
export function authorRoleOf(held: readonly string[]): DocumentAuthorRole | null {
  return (["COLLEGE_OFFICE", "EXAM_CELL", "HOD", "LIBRARY"] as const).find((r) => held.includes(r)) ?? null;
}

/** The printed name of an author side, for messages. */
export const AUTHOR_LABELS: Record<DocumentAuthorRole, string> = { COLLEGE_OFFICE: "College Office", EXAM_CELL: "Exam Cell", HOD: "HOD", LIBRARY: "Library" };

/** The side a document belongs to: documents made before the Exam Cell and HODs could write them are the College Office's. */
export const authorRoleOfDocument = (doc: { authorRole?: string }): DocumentAuthorRole =>
  doc.authorRole === "EXAM_CELL" || doc.authorRole === "HOD" || doc.authorRole === "LIBRARY" ? doc.authorRole : "COLLEGE_OFFICE";

/** May this person write (edit, send, publish, withdraw, delete) this document? The College Office, the Exam Cell, or an HOD of the
 *  department it was written for. `departments` = the departments the person heads (HOD only). */
export function isAuthorOf(doc: { authorRole?: string; authorDepartment?: string }, held: readonly string[], departments: readonly string[] = []): boolean {
  const side = authorRoleOfDocument(doc);
  if (!held.includes(side)) return false;
  return side !== "HOD" || (!!doc.authorDepartment && departments.includes(doc.authorDepartment));
}

/** The College Leadership (level 3) roles a document can be sent in the name of. The one chosen approves or returns it. */
export const DOCUMENT_SENDER_ROLES: string[] = (Object.keys(ROLE_LEVEL) as UserRole[]).filter((r) => ROLE_LEVEL[r] === 3);
export const DOCUMENT_APPROVER_ROLES = DOCUMENT_SENDER_ROLES;

/** Everyone who may open the editor or act on a document; the server then decides per document and per action. */
export const DOCUMENT_EDITOR_ROLES = [...DOCUMENT_AUTHOR_ROLES, ...DOCUMENT_SENDER_ROLES];

/** Is the person (holding these roles) the sender of this document? A College Admin stands in for any sender (it works as
 *  the Principal and Vice Principal and holds every office role); a document made before senders existed belongs to the
 *  Principal / Vice Principal. */
export function isSenderOf(doc: { senderRole?: string }, held: string[]): boolean {
  if (held.includes("COLLEGE_ADMIN")) return true;
  return doc.senderRole ? held.includes(doc.senderRole) : held.includes("PRINCIPAL") || held.includes("VICE_PRINCIPAL");
}

/** Read published documents addressed to them: every college login. */
export const DOCUMENT_READER_ROLES = [
  "COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL", "HOD", "PANEL_MEMBER", "COLLEGE_STAFF", "DEAN", "IQAC_COORDINATOR", "T_AND_P",
  "R_AND_D", "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "COLLEGE_ACCOUNTS", "ACADEMICS",
  "PLACEMENT_DEPT", "WARDEN", "SPECIAL_FACULTY", "STUDENT", "RND_COORDINATOR",
];
