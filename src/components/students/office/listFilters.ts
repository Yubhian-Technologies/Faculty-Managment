import { PROMOTION_MODES, type PromotionMode } from "@/components/students/promotionModes";
import { readListChoice, readListInt, readListString } from "@/lib/listReturn";

export const DEFAULT_PAGE_SIZE = 20;
export const PAGE_SIZES = [10, 20, 30, 50]; // Pagination's options

// What a list request is filtered by - the values behind the filter bar, frozen
// at the moment Load was pressed. Empty string / "all" mean "no filter".
export interface StudentListFilters {
  search: string;
  department: string;
  /** The branch a feeder department is narrowed to - the student's Core Department. */
  coreDepartment: string;
  /**
   * The years the picked department is configured to teach, comma-separated -
   * what "All years" means once a department is chosen. Empty when no
   * department is picked, where "All years" still means every year.
   */
  years: string;
  course: string;
  year: string;
  /** "Regular" / "Lateral" filter studentType; "Detained" / "Discontinued" filter status instead. */
  studentType: string;
  rollFrom: string;
  rollTo: string;
  /** A section name, UNASSIGNED_SECTION, or "all". */
  section: string;
  /** A mentor's login uid, NO_MENTOR, or "all" (lib/students/mentorFilter.ts). */
  mentor: string;
}

export function filtersToParams(f: StudentListFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (f.search) params.set("search", f.search);
  if (f.department !== "all") params.set("department", f.department);
  if (f.coreDepartment !== "all") params.set("coreDepartment", f.coreDepartment);
  if (f.year === "all" && f.years) params.set("years", f.years);
  if (f.course !== "all") params.set("course", f.course);
  if (f.year !== "all") params.set("year", f.year);
  if (f.studentType === "Detained") params.set("status", "DETAINED");
  else if (f.studentType === "Discontinued") params.set("status", "DISCONTINUED");
  // Regular / Lateral are read however they were recorded (REGULAR, blank, LE ...), not as an exact match.
  else if (f.studentType === "Regular" || f.studentType === "Lateral") params.set("entry", f.studentType.toLowerCase());
  if (f.rollFrom) params.set("rollFrom", f.rollFrom);
  if (f.rollTo) params.set("rollTo", f.rollTo);
  if (f.section !== "all") params.set("section", f.section);
  if (f.mentor !== "all") params.set("mentor", f.mentor);
  return params;
}

// Graduated Students used to be its own sidebar entry (/college-office/graduates);
// it now lives here as a sub-tab (top-right pill), matching the pattern
// principal/students already uses - see PrincipalStudentsPage. The old route
// still works standalone for any existing bookmarks/links. Promotion is the
// same StudentPromotionsPanel Principal/VP use (POST /api/college/students/promote,
// which now also accepts COLLEGE_OFFICE) - College Office runs the cohort
// promotion/graduation itself rather than asking Principal to. Promotion (year or semester, PromotionTab) and
// Detained & Discontinued are tabs, as on the Principal's page; /college-office/semester-promotion and
// /college-office/detained-students still work on their own.
export const STUDENT_TABS = [
  { key: "roster", label: "All Students" },
  { key: "strength", label: "Enrolled Students" },
  { key: "promotion", label: "Promotion" },
  { key: "detained", label: "Detained & Discontinued" },
  { key: "graduates", label: "Graduated" },
] as const;
export type StudentTabKey = (typeof STUDENT_TABS)[number]["key"];

export function ordinalYear(year: number) {
  const suffix = year === 1 ? "st" : year === 2 ? "nd" : year === 3 ? "rd" : "th";
  return `${year}${suffix} Year`;
}

/** What the address bar says the list was showing: read once, on arrival. */
export function restoreListState(searchParams: URLSearchParams) {
  const yearParam = searchParams.get("year") ?? "";
  const yearsParam = searchParams.get("years") ?? "";
  const filters: StudentListFilters = {
    search: readListString(searchParams, "q", ""),
    department: readListString(searchParams, "department", "all"),
    coreDepartment: readListString(searchParams, "coreDepartment", "all"),
    years: /^\d+(,\d+)*$/.test(yearsParam) ? yearsParam : "",
    course: readListString(searchParams, "course", "all"),
    year: /^\d+$/.test(yearParam) ? yearParam : "all",
    studentType: readListChoice<string>(searchParams, "studentType", ["Regular", "Lateral", "Detained", "Discontinued"], "all"),
    rollFrom: readListString(searchParams, "rollFrom", ""),
    rollTo: readListString(searchParams, "rollTo", ""),
    section: readListString(searchParams, "section", "all"),
    mentor: readListString(searchParams, "mentor", "all"),
  };
  return {
    load: searchParams.get("load") === "1",
    tab: readListChoice(searchParams, "tab", STUDENT_TABS.map((t) => t.key), "roster"),
    promo: readListChoice(searchParams, "promo", PROMOTION_MODES, "semester") as PromotionMode,
    filters,
    page: readListInt(searchParams, "page", 1),
    pageSize: readListInt(searchParams, "pageSize", DEFAULT_PAGE_SIZE, { allowed: PAGE_SIZES }),
  };
}

/** The overview above the list follows the applied Department / Branch / Course / Year only. */
export function overviewQueryOf(f: StudentListFilters): string {
  const q = new URLSearchParams();
  if (f.department !== "all") q.set("department", f.department);
  if (f.coreDepartment !== "all") q.set("coreDepartment", f.coreDepartment);
  if (f.course !== "all") q.set("course", f.course);
  if (f.year !== "all") q.set("year", f.year);
  else if (f.years) q.set("years", f.years);
  return q.toString();
}
