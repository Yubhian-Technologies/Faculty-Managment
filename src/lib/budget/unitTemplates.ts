import {
  BUDGET_SUBCATEGORIES,
  categoryGroupTotal,
  NON_RECURRING_CATEGORIES,
  RECURRING_CATEGORIES,
  type BudgetCategoryGroup,
  type UserRole,
} from "@/types";

export const COLLEGE_OFFICE_INCOME_CATEGORIES = [
  "Tuition Fee",
  "Research Grants",
  "Hospital Revenue (clinic wise)",
  "Hostel Fee and Mess Fee",
  "Transportation Fee",
  "Other Revenue (Radio Vishnu 90.4)",
  "Other",
] as const;

export const COLLEGE_OFFICE_PHYSICAL_CATEGORIES = [
  "Advertisement Expenses",
  "Audit Fee",
  "Bank Charges",
  "Books and Periodicals, Journals",
  "Electricity Charges",
  "Financial Charges / Interest Charges",
  "General Expenses",
  "Guest House Maintenance",
  "Horticulture Expenses",
  "House Keeping Charges",
  "Students Insurance and Building Insurance",
  "Professional Charges",
  "Rates and Taxes, Professional Tax, Property Tax",
  "Repairs and Maintenance",
  "Security Charges",
  "Telephone Charges",
  "Transportation of Goods and Service",
  "Water Treatment Plant Maintenance",
  "Sewage Treatment Plant Expenses",
] as const;

export const COLLEGE_OFFICE_ACADEMIC_CATEGORIES = [
  "Statutory Inspections and Accreditation Expenses",
  "Affiliation Fee",
  "JNTU Common Service Fees",
  "Students Gifts, Merit Prizes",
  "Governing Body Expenses",
  "Faculty Car Hire Charges",
  "Staff Conveyance and Travelling Expenses",
  "Hospital / Stipend Expenses",
  "Hospitality Charges",
  "Inspection Charges (AICTE / JNTU / NTRUHS)",
  "Internet / Website Expenses",
  "Students Extra Co-Curricular Activities",
  "PG New Courses / New Colleges",
  "Postage and Courier Charges",
  "FM / VTV Maintenance",
  "Students Concession fee",
] as const;

export const COLLEGE_OFFICE_PERSONNEL_CATEGORIES = [
  "Personnel Expenses",
] as const;

export const COLLEGE_OFFICE_RECURRING_CATEGORIES = [
  ...COLLEGE_OFFICE_PHYSICAL_CATEGORIES,
  ...COLLEGE_OFFICE_ACADEMIC_CATEGORIES,
  ...COLLEGE_OFFICE_PERSONNEL_CATEGORIES,
  "Other",
] as const;

export const COLLEGE_OFFICE_NON_RECURRING_CATEGORIES = [
  "Infrastructure Requirements",
  "Furniture and Fixtures",
  "Electrical Equipment",
  "Motor Vehicles",
  "Other",
] as const;

export const COLLEGE_OFFICE_SUBCATEGORIES: Record<string, readonly string[]> = {
  "Tuition Fee": [
    "B.Tech / B.Pharm / BDS / Polytechnic / School",
    "M.Tech / M.Pharm / MDS / MBA / MCA",
  ],
  "Repairs and Maintenance": [
    "Building Maintenance",
    "Vehicle Maintenance",
    "Electrical Maintenance",
    "Computer Maintenance",
    "Generator Maintenance",
    "Furniture Maintenance",
  ],
  "Statutory Inspections and Accreditation Expenses": [
    "NBA / NAAC / Autonomous / FFC",
  ],
  "Students Extra Co-Curricular Activities": [
    "1st Induction Program",
    "Annual Day Expenses",
    "Specify and other Functions",
  ],
  "Personnel Expenses": [
    "Salaries and Wages (including contract lecturers & workers)",
    "Provident Fund (EPF+FPF)",
    "Staff Welfare",
    "Contribution to ESI",
    "Mediclaim",
    "Gratuity Provision / Premium",
  ],
};

export const R_AND_D_RECURRING_CATEGORIES = [
  "Research and Development",
  "Other",
] as const;

export const R_AND_D_SUBCATEGORIES: Record<string, readonly string[]> = {
  "Research and Development": [
    "In House R & D",
    "Consultancy Incentives",
    "Seed Funding",
    "Incentives for Paper Publication",
    "Incentives on Patents",
  ],
};

export const EXAM_CELL_RECURRING_CATEGORIES = [
  "Examination Expenses, Board of Study Expenses",
  "Grants Expenditure",
  "Board of Study Expenses",
  "Other",
] as const;

export const PLACEMENT_RECURRING_CATEGORIES = [
  "Placement, Training and Recruitment Cell",
  "Other",
] as const;

export const LIBRARY_NON_RECURRING_CATEGORIES = [
  "Library Books and Journals",
  "Other",
] as const;

export const LIBRARY_RECURRING_CATEGORIES = [
  "Books and Periodicals, Journals",
  "Other",
] as const;

export const PD_NON_RECURRING_CATEGORIES = [
  "Sports Equipment",
  "Other",
] as const;

export const PD_RECURRING_CATEGORIES = [
  "Sports & Ground Maintenance",
  "Other",
] as const;

export const UNIT_ONLY_OTHER_CATEGORIES = ["Other"] as const;

export interface BudgetUnitTemplate {
  hasIncome: boolean;
  incomeCategories: readonly string[];
  nonRecurringCategories: readonly string[];
  recurringCategories: readonly string[];
  subCategories: Record<string, readonly string[]>;
  isCollegeOfficeTemplate?: boolean;
}

export function getBudgetTemplateForUnit(unitRole?: UserRole | string | null): BudgetUnitTemplate {
  switch (unitRole) {
    case "COLLEGE_OFFICE":
      return {
        hasIncome: true,
        incomeCategories: COLLEGE_OFFICE_INCOME_CATEGORIES,
        nonRecurringCategories: COLLEGE_OFFICE_NON_RECURRING_CATEGORIES,
        recurringCategories: COLLEGE_OFFICE_RECURRING_CATEGORIES,
        subCategories: COLLEGE_OFFICE_SUBCATEGORIES,
        isCollegeOfficeTemplate: true,
      };
    case "EXAM_CELL":
      return {
        hasIncome: false,
        incomeCategories: [],
        nonRecurringCategories: UNIT_ONLY_OTHER_CATEGORIES,
        recurringCategories: EXAM_CELL_RECURRING_CATEGORIES,
        subCategories: {},
      };
    case "PLACEMENT_DEPT":
      return {
        hasIncome: false,
        incomeCategories: [],
        nonRecurringCategories: UNIT_ONLY_OTHER_CATEGORIES,
        recurringCategories: PLACEMENT_RECURRING_CATEGORIES,
        subCategories: {},
      };
    case "LIBRARY":
      return {
        hasIncome: false,
        incomeCategories: [],
        nonRecurringCategories: LIBRARY_NON_RECURRING_CATEGORIES,
        recurringCategories: LIBRARY_RECURRING_CATEGORIES,
        subCategories: {},
      };
    case "PD":
      return {
        hasIncome: false,
        incomeCategories: [],
        nonRecurringCategories: PD_NON_RECURRING_CATEGORIES,
        recurringCategories: PD_RECURRING_CATEGORIES,
        subCategories: {},
      };
    case "R_AND_D":
      return {
        hasIncome: false,
        incomeCategories: [],
        nonRecurringCategories: UNIT_ONLY_OTHER_CATEGORIES,
        recurringCategories: R_AND_D_RECURRING_CATEGORIES,
        subCategories: R_AND_D_SUBCATEGORIES,
      };
    default:
      return {
        hasIncome: false,
        incomeCategories: [],
        nonRecurringCategories: NON_RECURRING_CATEGORIES,
        recurringCategories: RECURRING_CATEGORIES,
        subCategories: BUDGET_SUBCATEGORIES,
      };
  }
}

const PHYSICAL_SET = new Set<string>(COLLEGE_OFFICE_PHYSICAL_CATEGORIES);
const ACADEMIC_SET = new Set<string>(COLLEGE_OFFICE_ACADEMIC_CATEGORIES);
const PERSONNEL_SET = new Set<string>(COLLEGE_OFFICE_PERSONNEL_CATEGORIES);

export interface CollegeOfficeRecurringBreakdown {
  physicalTotal: number;  // Total A
  academicTotal: number;  // Total B
  personnelTotal: number; // Total C
  otherTotal: number;
  recurringTotal: number; // Total D = A + B + C (+ custom "Other")
}

export function collegeOfficeRecurringSubtotals(groups: BudgetCategoryGroup[] | undefined): CollegeOfficeRecurringBreakdown {
  let physicalTotal = 0;
  let academicTotal = 0;
  let personnelTotal = 0;
  let otherTotal = 0;

  for (const g of groups ?? []) {
    const t = categoryGroupTotal(g);
    const cat = g.category?.trim() ?? "";
    if (PHYSICAL_SET.has(cat)) physicalTotal += t;
    else if (ACADEMIC_SET.has(cat)) academicTotal += t;
    else if (PERSONNEL_SET.has(cat)) personnelTotal += t;
    else otherTotal += t;
  }

  return {
    physicalTotal,
    academicTotal,
    personnelTotal,
    otherTotal,
    recurringTotal: physicalTotal + academicTotal + personnelTotal + otherTotal,
  };
}
