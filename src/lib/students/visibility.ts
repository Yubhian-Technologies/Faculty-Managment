// Student Data Visibility: which groups of student details each role sees, chosen by the Principal
// (colleges/{c}/settings/studentDataVisibility). Pure rules - safe in the browser.
//
// Until the Principal saves, NOTHING here applies and every screen behaves as it did before the setting existed
// (the lists' own rule in listProjection.ts; full records elsewhere). Once saved, the saved choice applies to lists,
// profiles, the profile PDF, exports and edits. Principal, Vice Principal, College Office and Super Admin always see
// everything. Name, Regd. No, department, year, section, status and photo are always visible.

import { ROSTER_FIELDS } from "@/lib/students/rosterFields";

export interface DataGroup { id: string; label: string; keys: string[] }

const educationKeys = ROSTER_FIELDS.map((f) => f.key).filter((k) => /^(ssc|inter|diploma|degree)[A-Z]/.test(k));

export const DATA_GROUPS: DataGroup[] = [
  { id: "aadhaar", label: "Aadhaar", keys: ["aadharNo"] },
  { id: "rationCard", label: "Ration Card", keys: ["rationCardNo"] },
  { id: "bank", label: "Bank Details", keys: ["bankAccountNo", "bankName", "ifscCode"] },
  { id: "caste", label: "Caste", keys: ["caste", "subCaste"] },
  { id: "religion", label: "Religion", keys: ["religion"] },
  { id: "scholarship", label: "Scholarship", keys: ["scholarship"] },
  { id: "entrance", label: "Entrance Ranks", keys: ["entranceType", "entranceRank", "jeeRank", "jeePercentage"] },
  { id: "disability", label: "Disability", keys: ["physicallyHandicapped", "handicappedType"] },
  { id: "otherPersonal", label: "Other Personal", keys: ["identificationMarks", "studiedOutsideAP", "studiedOutsideAPDetails", "familyIdLinkedOtherState", "familyIdLinkedOtherStateDetails", "parentsWorkingOutside", "parentsWorkingOutsideDetails"] },
  { id: "studentContact", label: "Student Contact", keys: ["mobileNo", "landLineNo", "email"] },
  { id: "parentContact", label: "Parent / Guardian Contact", keys: ["fatherContactNo", "motherContactNo", "guardianContact"] },
  { id: "family", label: "Family Details and Income", keys: ["fatherName", "fatherOccupation", "motherName", "motherOccupation", "guardianName", "annualIncome"] },
  { id: "addresses", label: "Addresses", keys: ["temporaryAddress", "permanentAddressSameAsTemporary", "permanentAddress", "state", "district", "distanceFromResidenceKm"] },
  { id: "dateOfBirth", label: "Date of Birth", keys: ["dateOfBirth"] },
  { id: "education", label: "Previous Education", keys: ["lastAttendedInstitution", ...educationKeys] },
];

export const VISIBILITY_COLUMNS = [
  { id: "HOD", label: "HOD" },
  { id: "FACULTY", label: "Faculty" },
  { id: "LIBRARY", label: "Library" },
  { id: "PLACEMENT", label: "T&P / Placement" },
  { id: "EXAM_CELL", label: "Exam Cell" },
  { id: "HOSTEL", label: "Hostel" },
  { id: "OTHER", label: "Other Staff" },
] as const;

export type VisibilityColumn = (typeof VISIBILITY_COLUMNS)[number]["id"];
/** Saved choice: the hidden group ids of each column. */
export type HiddenByColumn = Record<VisibilityColumn, string[]>;

const SEES_EVERYTHING = new Set(["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE"]);
const HOSTEL_ROLES = new Set(["HOSTEL", "WARDEN", "CHIEF_WARDEN", "DEPUTY_CHIEF_WARDEN"]);

/** The column a role falls under; null = sees everything, the setting never applies. */
export function columnOf(role: string): VisibilityColumn | null {
  if (SEES_EVERYTHING.has(role)) return null;
  if (role === "HOD") return "HOD";
  if (role === "PANEL_MEMBER") return "FACULTY";
  if (role === "LIBRARY") return "LIBRARY";
  if (role === "T_AND_P" || role === "PLACEMENT_DEPT") return "PLACEMENT";
  if (role === "EXAM_CELL") return "EXAM_CELL";
  if (HOSTEL_ROLES.has(role)) return "HOSTEL";
  return "OTHER";
}

const SENSITIVE = ["aadhaar", "rationCard", "bank", "caste", "religion", "scholarship", "entrance", "disability", "otherPersonal"];

/** What the settings card starts from: what each column's lists show today. */
export function defaultHidden(): HiddenByColumn {
  return {
    HOD: [...SENSITIVE], FACULTY: [...SENSITIVE], LIBRARY: DATA_GROUPS.map((g) => g.id),
    PLACEMENT: [], EXAM_CELL: [], HOSTEL: [], OTHER: [],
  };
}

export function hiddenKeysOf(groupIds: readonly string[]): Set<string> {
  const wanted = new Set(groupIds);
  return new Set(DATA_GROUPS.filter((g) => wanted.has(g.id)).flatMap((g) => g.keys));
}

/** A copy without the hidden fields. */
export function redactStudent<T extends object>(student: T, hidden: ReadonlySet<string>): T {
  const out = { ...student } as Record<string, unknown>;
  for (const key of hidden) delete out[key];
  return out as T;
}

/** The request body of a save: every column, known group ids only. null = not usable. */
export function cleanHiddenInput(input: unknown): HiddenByColumn | null {
  if (!input || typeof input !== "object") return null;
  const known = new Set(DATA_GROUPS.map((g) => g.id));
  const out = {} as HiddenByColumn;
  for (const { id } of VISIBILITY_COLUMNS) {
    const list = (input as Record<string, unknown>)[id];
    if (!Array.isArray(list) || list.some((g) => typeof g !== "string" || !known.has(g))) return null;
    out[id] = DATA_GROUPS.map((g) => g.id).filter((g) => list.includes(g));
  }
  return out;
}
