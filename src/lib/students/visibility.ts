// Student Data Visibility: which student details each role sees, chosen by the Principal
// (colleges/{c}/settings/studentDataVisibility). Pure rules - safe in the browser.
//
// Until the Principal saves, NOTHING here applies and every screen behaves as it did before the setting existed
// (the lists' own rule in listProjection.ts; full records elsewhere). Once saved, the saved choice applies to lists,
// profiles, the profile PDF, exports and edits. Principal, Vice Principal, College Office and Super Admin always see
// everything. Name, Regd. No, department, year, section, status and photo are always visible.

import { REDACTED_FOR_DEPARTMENT_ROLES } from "@/lib/students/listProjection";
import { PREVIOUS_EDUCATION_KEYS, ROSTER_FIELDS } from "@/lib/students/rosterFields";

/** One tick on the card. `id` is what is saved; `keys` are the record fields it hides. */
export interface DataField { id: string; label: string; keys: string[] }
export interface DataGroup { id: string; label: string; fields: DataField[]; /** Shown on the card, never hidden. */ locked: string[] }

const ROSTER_LABEL = new Map(ROSTER_FIELDS.map((f) => [f.key, f.label.replace(/ \((YYYY-MM-DD|Yes\/No)\)/, "")]));
const LABEL_OVERRIDES: Record<string, string> = {
  studiedOutsideAP: "Studied Outside Andhra Pradesh", familyIdLinkedOtherState: "Family ID Linked to Another State",
  parentsWorkingOutside: "Parents Working in Other States / Country", physicallyHandicapped: "Physically Handicapped and Type",
  permanentAddress: "Permanent Address",
};
/** A follow-up answer goes with its question: hidden alone it would be blanked by the edit form's save. */
const FOLLOW_UPS: Record<string, string[]> = {
  physicallyHandicapped: ["handicappedType"], studiedOutsideAP: ["studiedOutsideAPDetails"],
  familyIdLinkedOtherState: ["familyIdLinkedOtherStateDetails"], parentsWorkingOutside: ["parentsWorkingOutsideDetails"],
  permanentAddress: ["permanentAddressSameAsTemporary"],
};

const field = (key: string): DataField => ({ id: key, label: LABEL_OVERRIDES[key] ?? ROSTER_LABEL.get(key) ?? key, keys: [key, ...(FOLLOW_UPS[key] ?? [])] });
const group = (id: string, label: string, keys: readonly string[], locked: string[] = []): DataGroup => ({ id, label, fields: keys.map(field), locked });

/** Every student detail, by section. A new roster field belongs here (visibility.test.ts fails until it is). */
export const DATA_GROUPS: DataGroup[] = [
  group("academic", "Academic Details", [
    "studentType", "admissionNo", "hallTicketNo", "dateOfAdmission", "dateOfJoining", "admissionType", "seatType",
    "entranceType", "entranceRank", "jeeRank", "jeePercentage", "scholarship", "lastAttendedInstitution",
  ], ["Regd. No", "Course", "Department", "Core Department", "Year", "Section", "Status", "Regulation", "Batch", "Lab Batch"]),
  group("personal", "Personal Details", [
    "gender", "dateOfBirth", "bloodGroup", "caste", "subCaste", "religion", "nationality", "motherTongue",
    "hosteller", "physicallyHandicapped", "identificationMarks",
  ], ["Name", "Photo"]),
  group("contact", "Contact Details", ["mobileNo", "landLineNo", "email"]),
  group("address", "Address Details", ["temporaryAddress", "permanentAddress", "state", "district", "distanceFromResidenceKm"]),
  group("family", "Family and Guardian Details", [
    "fatherName", "fatherContactNo", "fatherOccupation", "motherName", "motherContactNo", "motherOccupation",
    "annualIncome", "guardianName", "guardianContact",
  ]),
  group("identity", "Identity and Bank Details", ["aadharNo", "rationCardNo", "bankAccountNo", "bankName", "ifscCode"]),
  group("education", "Previous Education", PREVIOUS_EDUCATION_KEYS),
  group("additional", "Additional Information", ["studiedOutsideAP", "familyIdLinkedOtherState", "parentsWorkingOutside", "remarks"]),
];

export const DATA_FIELDS: DataField[] = DATA_GROUPS.flatMap((g) => g.fields);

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
/** Saved choice: the hidden field ids of each column. */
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

/** The groups saved before each field had its own tick (no `version` on the document). */
const LEGACY_GROUPS: Record<string, readonly string[]> = {
  aadhaar: ["aadharNo"], rationCard: ["rationCardNo"], bank: ["bankAccountNo", "bankName", "ifscCode"],
  caste: ["caste", "subCaste"], religion: ["religion"], scholarship: ["scholarship"],
  entrance: ["entranceType", "entranceRank", "jeeRank", "jeePercentage"], disability: ["physicallyHandicapped"],
  otherPersonal: ["identificationMarks", "studiedOutsideAP", "familyIdLinkedOtherState", "parentsWorkingOutside"],
  studentContact: ["mobileNo", "landLineNo", "email"], parentContact: ["fatherContactNo", "motherContactNo", "guardianContact"],
  family: ["fatherName", "fatherOccupation", "motherName", "motherOccupation", "guardianName", "annualIncome"],
  addresses: ["temporaryAddress", "permanentAddress", "state", "district", "distanceFromResidenceKm"],
  dateOfBirth: ["dateOfBirth"], education: ["lastAttendedInstitution", ...PREVIOUS_EDUCATION_KEYS],
};
/** Fields the old groups did not cover: they stay as they were, except that Library lists never carried them. */
const NOT_IN_LEGACY = DATA_FIELDS.map((f) => f.id).filter((id) => !Object.values(LEGACY_GROUPS).flat().includes(id));

export const VISIBILITY_VERSION = 2;

const inCardOrder = (ids: ReadonlySet<string>) => DATA_FIELDS.map((f) => f.id).filter((id) => ids.has(id));

/** A stored choice as field ids, whichever way it was saved. */
export function storedHidden(stored: { hidden: Partial<HiddenByColumn>; version?: number }): HiddenByColumn {
  const out = {} as HiddenByColumn;
  for (const { id } of VISIBILITY_COLUMNS) {
    let list = stored.hidden[id] ?? [];
    if (stored.version !== VISIBILITY_VERSION) {
      list = [...list.flatMap((g) => LEGACY_GROUPS[g] ?? []), ...(id === "LIBRARY" ? NOT_IN_LEGACY : [])];
    }
    out[id] = inCardOrder(new Set(list));
  }
  return out;
}

/** What the settings card starts from: what each column's lists show today. */
export function defaultHidden(): HiddenByColumn {
  const sensitive = inCardOrder(new Set(REDACTED_FOR_DEPARTMENT_ROLES));
  return {
    HOD: [...sensitive], FACULTY: [...sensitive], LIBRARY: DATA_FIELDS.map((f) => f.id),
    PLACEMENT: [], EXAM_CELL: [], HOSTEL: [], OTHER: [],
  };
}

export function hiddenKeysOf(fieldIds: readonly string[]): Set<string> {
  const wanted = new Set(fieldIds);
  return new Set(DATA_FIELDS.filter((f) => wanted.has(f.id)).flatMap((f) => f.keys));
}

/** A copy without the hidden fields. */
export function redactStudent<T extends object>(student: T, hidden: ReadonlySet<string>): T {
  const out = { ...student } as Record<string, unknown>;
  for (const key of hidden) delete out[key];
  return out as T;
}

/** The request body of a save: every column, known field ids only. null = not usable. */
export function cleanHiddenInput(input: unknown): HiddenByColumn | null {
  if (!input || typeof input !== "object") return null;
  const known = new Set(DATA_FIELDS.map((f) => f.id));
  const out = {} as HiddenByColumn;
  for (const { id } of VISIBILITY_COLUMNS) {
    const list = (input as Record<string, unknown>)[id];
    if (!Array.isArray(list) || list.some((g) => typeof g !== "string" || !known.has(g))) return null;
    out[id] = inCardOrder(new Set(list as string[]));
  }
  return out;
}
