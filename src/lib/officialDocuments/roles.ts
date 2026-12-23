// Who may do what with official documents. Role guards live in the routes; these are the lists they pass.

/** Compose, edit, delete, send for approval, publish and withdraw documents: the College Office only (a College Admin holds that side too). */
export const DOCUMENT_AUTHOR_ROLES = ["COLLEGE_OFFICE"];

/** Approve or return a document waiting for approval. They never write or edit one. */
export const DOCUMENT_APPROVER_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL"];

/** Read published documents addressed to them: every college login. */
export const DOCUMENT_READER_ROLES = [
  "COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL", "HOD", "PANEL_MEMBER", "COLLEGE_STAFF", "DEAN", "IQAC_COORDINATOR", "T_AND_P",
  "R_AND_D", "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "COLLEGE_ACCOUNTS", "ACADEMICS",
  "PLACEMENT_DEPT", "SPECIAL_FACULTY", "STUDENT", "CLASS_LEADER", "RND_COORDINATOR",
];
