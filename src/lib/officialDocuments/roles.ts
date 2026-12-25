import { ROLE_LEVEL, type UserRole } from "@/types/core";

// Who may do what with official documents. Role guards live in the routes; these are the lists they pass.

/** Compose, edit, delete, send for approval, publish and withdraw documents: the College Office only (a College Admin holds that side too). */
export const DOCUMENT_AUTHOR_ROLES = ["COLLEGE_OFFICE"];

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
  "PLACEMENT_DEPT", "WARDEN", "SPECIAL_FACULTY", "STUDENT", "CLASS_LEADER", "RND_COORDINATOR",
];
