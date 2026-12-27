import type { Timestamp } from "firebase/firestore";
import type { UserRole } from "./core";
import type { BudgetUnitType } from "@/lib/budget/budgetUnits";

// ─── Budget Request (HOD → Principal L1 verification → Finance) ───────────────
// Cross-role type: lives outside finance.ts (which stays Finance-internal only).

export type BudgetRequestStatus =
  | "PENDING_SUBMISSION"             // Auto-created by a Budget Cycle approval; HOD hasn't filled it in yet
  | "PENDING_PRINCIPAL_VERIFICATION" // HOD submitted, awaiting Principal
  | "PRINCIPAL_ACCEPTED"             // Principal accepted/staged; queued for batch Submit to Finance
  | "RETURNED_TO_HOD"                // Principal or Finance sent it back; HOD can edit + resubmit
  | "L1_FROZEN"                      // Principal verified & submitted to Finance
  | "PRINCIPAL_REJECTED"             // terminal
  | "FINANCE_APPROVED"               // terminal; FinanceBudget auto-created
  | "FINANCE_REJECTED"               // terminal
  // Emergency requests (Principal/VP → Management → Finance) - see isEmergency below
  | "PENDING_MANAGEMENT_APPROVAL"    // Principal/VP submitted, awaiting Management
  | "RETURNED_TO_PRINCIPAL"          // Management or Finance sent it back; owner can edit + resubmit
  | "MANAGEMENT_REJECTED";           // terminal

export const BUDGET_REQUEST_STATUS_LABELS: Record<BudgetRequestStatus, string> = {
  PENDING_SUBMISSION: "Pending Submission",
  PENDING_PRINCIPAL_VERIFICATION: "Pending Principal Verification",
  PRINCIPAL_ACCEPTED: "Accepted by Principal",
  RETURNED_TO_HOD: "Returned to HOD",
  L1_FROZEN: "Submitted to Finance (L1 Freeze)",
  PRINCIPAL_REJECTED: "Rejected by Principal",
  FINANCE_APPROVED: "Approved by Finance",
  FINANCE_REJECTED: "Rejected by Finance",
  PENDING_MANAGEMENT_APPROVAL: "Pending Management Approval",
  RETURNED_TO_PRINCIPAL: "Returned to Requester",
  MANAGEMENT_REJECTED: "Rejected by Management",
};

export const NON_RECURRING_CATEGORIES = [
  "Infrastructure Builtup",
  "Lab Equipment for Department Development (Beyond Curriculum)",
  "Computers and Peripherals",
  "Software",
  "Furniture and Fixtures",
  "Air Conditioners",
  "LCD Projectors",
  "Electrical Equipments (UPS, etc.)",
  "RESEARCH – INHOUSE (Non Recurring Expenses)",
  "Other",
] as const;

export const RECURRING_CATEGORIES = [
  "Maintenance",
  "Calibration",
  "Lab Consumable",
  "FACULTY/STAFF DEVELOPMENT",
  "RESEARCH – INHOUSE",
  "STUDENTS DEVELOPMENT",
  "Other",
] as const;

export const BUDGET_SUBCATEGORIES: Record<string, readonly string[]> = {
  "FACULTY/STAFF DEVELOPMENT": [
    "Staff Salaries",
    "Seminars/Workshops/Conferences",
    "Promethian",
    "International Seminars",
    "National Seminars",
    "Faculty Develop. Programs",
    "Professional Society Membership",
    "Incentives & Rewards",
  ],
  "RESEARCH – INHOUSE": [
    "In house Research Activities",
    "Research Publication",
  ],
  "STUDENTS DEVELOPMENT": [
    "Organizing Inter Insti. Events",
    "Professional Memberships",
    "Organizing Alumni Events",
    "Training and Travel (Industrial Tours)",
    "Workshops/ Hackathons",
  ],
};

export function subCategoriesForCategory(category: string): readonly string[] {
  return BUDGET_SUBCATEGORIES[category] ?? [];
}

export interface BudgetRequestItem {
  id: string;
  subCategory?: string;
  title: string;
  description: string;
  price: number;
  extras: Record<string, string>; // values for category-defined fields + this item's own customFields
  customFields?: BudgetExtraFieldDef[]; // ad-hoc fields the HOD added for this item only, via "+ Add Field"
}

// HOD-set priority per category group - HOD dashboard only (see
// BudgetCategorySection's showPriority prop). Optional so existing stored
// groups without it still normalize/render fine everywhere else.
export type BudgetPriority = "NORMAL" | "PRIORITY_1" | "PRIORITY_2" | "PRIORITY_3";

export const BUDGET_PRIORITY_LABELS: Record<BudgetPriority, string> = {
  NORMAL: "Normal Priority",
  PRIORITY_1: "Priority 1",
  PRIORITY_2: "Priority 2",
  PRIORITY_3: "Priority 3",
};

export interface BudgetCategoryGroup {
  id: string;
  category: string;
  subCategory?: string;
  items: BudgetRequestItem[];
  priority?: BudgetPriority;
}

export interface BudgetApprovalAction {
  action: BudgetRequestStatus;
  byRole: "HOD" | "PRINCIPAL" | "VICE_PRINCIPAL" | "FINANCE" | "MANAGEMENT" | UserRole;
  byUid: string;
  byName: string;
  at: Timestamp;
  remarks?: string;
}

// Goods vs Non-Goods classification for emergency requests - derived server-side
// from which section (Non-Recurring vs Recurring) the request's items live in.
export type EmergencyRequestType = "GOODS" | "NON_GOODS";

export interface BudgetRequest {
  id: string;
  collegeId: string;
  hodUid: string;
  hodName: string;
  department: string;
  unitType?: BudgetUnitType;
  unitRole?: UserRole;
  academicYear: string;
  title: string;
  requestDate: string; // ISO date-time string - defaults to submission time
  nonRecurring: BudgetCategoryGroup[];
  recurring: BudgetCategoryGroup[];
  /** College Office only: projected income sources for the year (does not reduce Finance's allocated spending budget). */
  income?: BudgetCategoryGroup[];
  status: BudgetRequestStatus;
  history: BudgetApprovalAction[];
  financeBudgetId?: string;
  officeReviewedAt?: Timestamp;
  officeReviewedBy?: string;
  officeReviewedByName?: string;
  // Budget In-charge: a faculty member the HOD names to enter this department budget (see lib/budget/incharge.ts).
  // They save drafts only; the HOD submits. Cleared or changed by the HOD while the budget is being prepared.
  budgetInchargeUid?: string | null;
  budgetInchargeName?: string | null;
  budgetInchargeAssignedAt?: Timestamp;
  // Who last saved the items (HOD or the in-charge), shown to the HOD before they submit.
  lastDraftByUid?: string;
  lastDraftByName?: string;
  lastDraftAt?: Timestamp;
  // Set when this request was auto-created by a Budget Cycle approval
  // (see BudgetCycle below) rather than started ad hoc by the HOD.
  budgetCycleId?: string;
  submittedAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  // ─── Emergency request (Principal/VP → Management → Finance) ─────────────
  isEmergency?: boolean;
  emergencyReason?: string;
  emergencyType?: EmergencyRequestType;
  // Non-Goods emergency requests only: a report Finance attaches after approval,
  // visible to the requesting Principal/VP for viewing only.
  reportFileUrl?: string;
  reportFileName?: string;
  reportUploadedBy?: string;
  reportUploadedByName?: string;
  reportUploadedAt?: Timestamp;
}

// ─── Budget Cycle (Finance → Principal → auto-seeded department budgets) ──────
// Finance releases an institution-wide budget cycle instead of creating a
// single department's budget directly. Once the Principal approves it, one
// BudgetRequest per active department is auto-created with status
// PENDING_SUBMISSION (see src/app/api/college/budget-cycles/[id]/route.ts) -
// there is no separate "DepartmentBudget" table; BudgetRequest already is one.

export type BudgetCycleStatus = "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "RETURNED";

export const BUDGET_CYCLE_STATUS_LABELS: Record<BudgetCycleStatus, string> = {
  PENDING_APPROVAL: "Pending Principal Approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  RETURNED: "Returned for Correction",
};

export type BudgetType = "ANNUAL" | "REVISED" | "EMERGENCY";

export const BUDGET_TYPE_LABELS: Record<BudgetType, string> = {
  ANNUAL: "Annual",
  REVISED: "Revised",
  EMERGENCY: "Emergency",
};

export interface BudgetCycle {
  id: string;
  collegeId: string;
  title: string;
  financialYear: string;
  budgetType: BudgetType;
  releaseDate: Timestamp;
  submissionStartDate: string; // ISO date
  submissionDeadline: string; // ISO date
  description?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  allowLateSubmission: boolean;
  status: BudgetCycleStatus;
  createdBy: string;
  createdByName: string;
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: Timestamp;
  remarks?: string; // set on REJECT/RETURN
  officeShared?: boolean;
  officeSharedAt?: Timestamp;
  officeSharedBy?: string;
  officeSharedByName?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// What the budget form fills in by itself (GET budget-requests/[id]/suggestions): Staff Salaries as one generated
// line per faculty member priced from Payroll (HOD only), and the department's last approved budget for the rest.
export interface BudgetSuggestions {
  payMonth: string; // "YYYY-MM" the pay was read for
  hikePercent?: number;
  staffSalaries: BudgetRequestItem[];
  previous: { id: string; title: string; academicYear: string; income?: BudgetCategoryGroup[]; nonRecurring: BudgetCategoryGroup[]; recurring: BudgetCategoryGroup[] } | null;
}

export function daysRemaining(deadline: string): number {
  const ms = new Date(deadline).setHours(23, 59, 59, 999) - Date.now();
  return Math.ceil(ms / (24 * 60 * 60 * 1000));
}

export function effectiveBudgetCategory(category: string, subCategory?: string): string {
  return subCategory === "Staff Salaries" ? "Staff Salaries" : category;
}

export function isStaffSalariesItem(
  category: string,
  item: Pick<BudgetRequestItem, "subCategory">,
  groupSubCategory?: string
): boolean {
  return category === "Staff Salaries" || item.subCategory === "Staff Salaries" || groupSubCategory === "Staff Salaries";
}

export function isStaffSalariesGroup(
  group: Pick<BudgetCategoryGroup, "category" | "subCategory"> & { items?: Pick<BudgetRequestItem, "subCategory">[] }
): boolean {
  return (
    group.category === "Staff Salaries" ||
    group.subCategory === "Staff Salaries" ||
    (group.items ?? []).some((i) => i.subCategory === "Staff Salaries")
  );
}

export function categoryGroupTotal(group: BudgetCategoryGroup): number {
  return (group.items ?? []).reduce(
    (sum, item) => sum + itemTotal(item, group.category, item.subCategory ?? group.subCategory),
    0
  );
}

export function sectionTotal(groups: BudgetCategoryGroup[] | undefined): number {
  return (groups ?? []).reduce((sum, group) => sum + categoryGroupTotal(group), 0);
}

export function budgetRequestTotal(req: Pick<BudgetRequest, "nonRecurring" | "recurring">): number {
  return sectionTotal(req.nonRecurring) + sectionTotal(req.recurring);
}

export function incomeTotal(income: BudgetCategoryGroup[] | undefined): number {
  return sectionTotal(income);
}

export function budgetSurplusBeforeCapex(req: Pick<BudgetRequest, "income" | "recurring">): number {
  return incomeTotal(req.income) - sectionTotal(req.recurring);
}

export function budgetNetSurplus(req: Pick<BudgetRequest, "income" | "recurring" | "nonRecurring">): number {
  return incomeTotal(req.income) - sectionTotal(req.recurring) - sectionTotal(req.nonRecurring);
}

// ─── Category-driven dynamic item fields ───────────────────────────────────
// Every item always carries a base set (title, description, price); each
// category can additionally declare its own extra fields (e.g. Quantity +
// Specification for Lab Equipment, Designation for Staff Salaries), so
// the item-entry form adapts to whatever a given category actually needs.

export type BudgetExtraFieldType = "TEXT" | "NUMBER" | "SELECT";

export interface BudgetExtraFieldDef {
  key: string; // e.g. "quantity", "specification", "salaryStructureId"
  label: string;
  type: BudgetExtraFieldType;
  placeholder?: string;
  isMultiplier?: boolean; // numeric extra field that multiplies with price for the item total
  options?: { value: string; label: string }[]; // SELECT fields; may be populated dynamically at render time instead
}

export interface BudgetCategoryFieldConfig {
  extraFields: BudgetExtraFieldDef[];
  fixedTotalMultiplier?: number; // e.g. 12 for Staff Salaries (Price × 12), overrides any multiplier extra field
  priceLabel?: string; // defaults to "Unit Price" if a multiplier field exists, else "Amount"
  totalLabel?: string; // defaults to "Total"
}

const QUANTITY_FIELD: BudgetExtraFieldDef = { key: "quantity", label: "Quantity", type: "NUMBER", isMultiplier: true, placeholder: "1" };

export const CATEGORY_FIELD_CONFIG: Record<string, BudgetCategoryFieldConfig> = {
  // Options for the "salaryStructureId" SELECT are injected dynamically by
  // BudgetItemsTable (fetched from /api/college/salary-structures), not here.
  // Picking a designation also auto-fills extras.headcount (see itemTotal
  // below) with how many active faculty in the department hold it, so one
  // line item covers every staff member at that designation, not just one.
  "Staff Salaries": {
    extraFields: [{ key: "salaryStructureId", label: "Designation", type: "SELECT", options: [] }],
    fixedTotalMultiplier: 12,
    priceLabel: "Monthly Salary (per staff)",
    totalLabel: "Annual Cost (all staff)",
  },
  // Current Non-Recurring categories
  "Infrastructure Builtup": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. Lab renovation / partition" }] },
  "Lab Equipment for Department Development (Beyond Curriculum)": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. 100MHz, 4-channel" }] },
  "Computers and Peripherals": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. i7, 16GB RAM, 512GB SSD" }] },
  "Software": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. Annual / Perpetual license" }] },
  "Furniture and Fixtures": { extraFields: [QUANTITY_FIELD, { key: "justification", label: "Justification", type: "TEXT" }] },
  "Air Conditioners": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. 2 Ton Split AC" }] },
  "LCD Projectors": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. 4000 Lumens, HDMI" }] },
  "Electrical Equipments (UPS, etc.)": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. 10 KVA Online UPS" }] },
  "RESEARCH – INHOUSE (Non Recurring Expenses)": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. Research equipment / apparatus" }] },
  // Office / Unit Non-Recurring categories
  "Infrastructure Requirements": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. Building / renovation / civil work" }] },
  "Electrical Equipment": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. Transformer / UPS / panel" }] },
  "Motor Vehicles": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. College bus / car" }] },
  "Library Books and Journals": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. Reference books / e-journals" }] },
  "Sports Equipment": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. Track & field / indoor games" }] },
  // Current Recurring categories
  "Maintenance": { extraFields: [] },
  "Calibration": { extraFields: [QUANTITY_FIELD] },
  "Lab Consumable": { extraFields: [QUANTITY_FIELD] },
  "FACULTY/STAFF DEVELOPMENT": { extraFields: [] },
  "RESEARCH – INHOUSE": { extraFields: [] },
  "STUDENTS DEVELOPMENT": { extraFields: [] },
  // Legacy category configs kept so historical requests continue totaling accurately
  "Lab Equipment": { extraFields: [QUANTITY_FIELD, { key: "specification", label: "Specification", type: "TEXT", placeholder: "e.g. 100MHz, 4-channel" }] },
  "Other Equipment": { extraFields: [QUANTITY_FIELD, { key: "justification", label: "Justification", type: "TEXT", placeholder: "e.g. For new staff room" }] },
  "Furniture": { extraFields: [QUANTITY_FIELD, { key: "justification", label: "Justification", type: "TEXT" }] },
  "Printing & Stationery": { extraFields: [QUANTITY_FIELD] },
  "Guest Faculty/Guest Lectures": { extraFields: [{ ...QUANTITY_FIELD, label: "Number of Lectures" }] },
  "Inhouse R&D Activities": { extraFields: [] },
  "Workshops/Seminars/Paper Presentations": { extraFields: [] },
  "Department Forum's Activities": { extraFields: [] },
  "Equipment Maintenance & Consumables": { extraFields: [] },
  "Miscellaneous/Unforeseen Items": { extraFields: [] },
  // "Other"/custom categories: no entry → falls back to base fields only.
};

export function fieldConfigForCategory(category: string): BudgetCategoryFieldConfig {
  return CATEGORY_FIELD_CONFIG[category] ?? { extraFields: [] };
}

// Preset item names per category, so the HOD picks from a standard list instead
// of retyping common line items every year (e.g. "Computers", "UPS AMC").
// Categories not listed here (or "Other") keep the free-text Title input.
export const CATEGORY_ITEM_OPTIONS: Record<string, string[]> = {
  "Computers and Peripherals": [
    "Computers", "Keyboard", "Mouse", "Hard Disk", "SMPS", "Monitor",
    "CISCO L2 Switch", "Patch Cables (2m)", "Patch Cables (3m)",
    "Indoor WiFi Access Point", "CC Camera", "NVR for CC Cameras", "Keyboard Channel",
  ],
  "LCD Projectors": [
    "LCD Projector", "LCD Projector Screen", "LCD VGA Cable (15m)",
    "HDMI Cable (15m)", "HDMI to VGA Converter", "LCD Power Cable (15m)",
  ],
  "Air Conditioners": ["Air Conditioner (1.5 Ton)", "Air Conditioner (2 Ton)", "Air Conditioner (3 Ton)"],
  "Electrical Equipments (UPS, etc.)": ["UPS", "UPS Batteries", "Generator", "Stabilizer"],
  "Furniture and Fixtures": ["Chairs", "Computer Tables", "Cupboards", "Benches"],
  "Maintenance": ["UPS AMC", "Equipment Maintenance", "AC Maintenance"],
  "RESEARCH – INHOUSE": ["Seed Money for Projects", "Patents", "Professional Body Activities"],
  // Legacy options
  "Lab Equipment": [
    "Computers", "Keyboard", "Mouse", "Hard Disk", "SMPS", "Monitor",
    "CISCO L2 Switch", "Patch Cables (2m)", "Patch Cables (3m)", "LCD VGA Cable (15m)",
    "HDMI Cable (15m)", "HDMI to VGA Converter", "LCD Projector", "LCD Projector Screen",
    "LCD Power Cable (15m)", "Keyboard Channel", "Indoor WiFi Access Point", "CC Camera", "NVR for CC Cameras",
  ],
  "Other Equipment": ["Air Conditioner (2 Ton)", "Air Conditioner (3 Ton)", "Water Purifier", "Generator"],
  "Furniture": ["Chairs", "Computer Tables", "Cupboards", "Benches"],
  "Equipment Maintenance & Consumables": ["UPS AMC", "Equipment Maintenance"],
  "Printing & Stationery": [
    "A-4 Reams", "Box Files", "Flat Files", "Student Handbooks", "Lab Manuals",
    "Chalk Piece Boxes", "Dusters", "Sketch Pens", "OHP Markers", "White Board Markers",
    "Legal Paper Reams", "A4 Cloth Covers", "A3 Cloth Covers", "Rubber Bands", "Door Mats",
    "Stick Files", "L-Folder Packs", "Envelope Covers (College)", "Envelope Covers (Brown)",
    "Student Attendance Registers", "Student & Staff ID Cards", "CMOS Batteries",
  ],
  "Workshops/Seminars/Paper Presentations": [
    "Conducting Workshop/Seminar", "Faculty Deputation", "Student Deputation", "Industrial Tours",
  ],
  "Inhouse R&D Activities": ["Seed Money for Projects", "Patents", "Professional Body Activities"],
};

export function itemTitleOptionsForCategory(category: string): string[] {
  return CATEGORY_ITEM_OPTIONS[category] ?? [];
}

// How many staff a Staff Salaries line item covers. Unset/empty means the
// item predates this field (or used "Custom" pricing) - treated as 1 so old
// requests keep totalling the same way they always did.
function itemHeadcount(item: BudgetRequestItem): number {
  const raw = item.extras.headcount;
  if (raw === undefined || raw === "") return 1;
  return Math.max(Number(raw) || 0, 0);
}

export function itemTotal(item: BudgetRequestItem, category: string, subCategory?: string): number {
  const cfg = fieldConfigForCategory(effectiveBudgetCategory(category, subCategory));
  if (cfg.fixedTotalMultiplier) return item.price * cfg.fixedTotalMultiplier * itemHeadcount(item);

  // A per-item ad-hoc field marked "use for total" takes precedence over the
  // category's own multiplier field (e.g. Quantity) when the HOD opts into one.
  const customMultiplierField = (item.customFields ?? []).find((f) => f.isMultiplier);
  if (customMultiplierField) {
    return item.price * (Number(item.extras[customMultiplierField.key]) || 1);
  }

  const multiplierField = cfg.extraFields.find((f) => f.isMultiplier);
  const rawStr = multiplierField ? item.extras[multiplierField.key] : item.extras.quantity;
  if (rawStr !== undefined && rawStr.trim() !== "") {
    const rawMult = Number(rawStr);
    return item.price * (Number.isFinite(rawMult) && rawMult >= 0 ? rawMult : 1);
  }
  return item.price;
}

const UNIVERSAL_ITEM_KEYS = ["quantity", "specification", "justification"] as const;

// When a group's category changes, keep extras values for keys still valid
// under the new category (plus universal template keys and ad-hoc customFields)
// and drop/blank the rest.
export function reconcileExtrasForCategory(items: BudgetRequestItem[], category: string, subCategory?: string): BudgetRequestItem[] {
  const validKeys = new Set([
    ...UNIVERSAL_ITEM_KEYS,
    ...fieldConfigForCategory(effectiveBudgetCategory(category, subCategory)).extraFields.map((f) => f.key),
  ]);
  return items.map((item) => {
    const extras: Record<string, string> = {};
    for (const key of validKeys) {
      if (item.extras[key] !== undefined) extras[key] = item.extras[key];
    }
    for (const f of item.customFields ?? []) extras[f.key] = item.extras[f.key] ?? "";
    return { ...item, extras };
  });
}

// Docs created before the Recurring/Non-Recurring restructure don't have these
// fields - default them so every consumer can assume the arrays always exist.
export function normalizeBudgetRequest<
  T extends { nonRecurring?: BudgetCategoryGroup[]; recurring?: BudgetCategoryGroup[]; income?: BudgetCategoryGroup[] }
>(
  req: T
): T & { nonRecurring: BudgetCategoryGroup[]; recurring: BudgetCategoryGroup[]; income: BudgetCategoryGroup[] } {
  return {
    ...req,
    nonRecurring: req.nonRecurring ?? [],
    recurring: req.recurring ?? [],
    income: req.income ?? [],
  };
}
