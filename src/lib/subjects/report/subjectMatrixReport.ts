import { formatDate } from "@/lib/utils";
import { semLabel } from "@/lib/academic/format";
import { compareSubjects, groupSubjectRows } from "@/lib/subjects/subjectOrder";
import { categoryLabel } from "@/lib/subjects/categoryDefinitions";
import { SUBJECT_TYPE_LABELS, type SubjectCategory, type SubjectType } from "@/types";

export type MatrixViewMode = "dept-wise" | "year-wise";
export type ExportLayoutMode = "grouped" | "consolidated";

export type SubjectMatrixColumnKey =
  | "sno"
  | "code"
  | "name"
  | "shortCode"
  | "department"
  | "yearSem"
  | "category"
  | "type"
  | "lectureHours"
  | "tutorialHours"
  | "practicalHours"
  | "hoursPerWeek"
  | "credits"
  | "marks";

export interface SubjectMatrixColumnDef {
  key: SubjectMatrixColumnKey;
  label: string;
  shortLabel: string;
  align: "left" | "center" | "right";
  numeric?: boolean;
}

export const SUBJECT_MATRIX_COLUMNS: SubjectMatrixColumnDef[] = [
  { key: "sno", label: "S.No", shortLabel: "S.No", align: "center" },
  { key: "code", label: "Subject Code", shortLabel: "Code", align: "left" },
  { key: "name", label: "Subject Name", shortLabel: "Subject Name", align: "left" },
  { key: "shortCode", label: "Short Code", shortLabel: "Short", align: "center" },
  { key: "department", label: "Department", shortLabel: "Dept", align: "left" },
  { key: "yearSem", label: "Year / Sem", shortLabel: "Yr/Sem", align: "center" },
  { key: "category", label: "Category", shortLabel: "Cat", align: "center" },
  { key: "type", label: "Type", shortLabel: "Type", align: "center" },
  { key: "lectureHours", label: "L", shortLabel: "L", align: "right", numeric: true },
  { key: "tutorialHours", label: "T", shortLabel: "T", align: "right", numeric: true },
  { key: "practicalHours", label: "P", shortLabel: "P", align: "right", numeric: true },
  { key: "hoursPerWeek", label: "Hrs/Wk", shortLabel: "Hrs", align: "right", numeric: true },
  { key: "credits", label: "Credits", shortLabel: "Cr", align: "right", numeric: true },
  { key: "marks", label: "Marks (I+E=T)", shortLabel: "Marks", align: "center" },
];

export const DEFAULT_MATRIX_COLUMNS: SubjectMatrixColumnKey[] = [
  "sno",
  "code",
  "name",
  "category",
  "type",
  "lectureHours",
  "tutorialHours",
  "practicalHours",
  "hoursPerWeek",
  "credits",
];

export interface SubjectMatrixRow {
  id: string;
  subjectId: string;
  code: string;
  name: string;
  shortCode?: string;
  departmentId: string;
  departmentName: string;
  year: number;
  semester: number;
  regulation: string;
  courseName: string;
  category?: SubjectCategory;
  /** The category with the college's full form, e.g. "Value Added Course (VAC)". */
  categoryName?: string;
  customCategory?: string;
  type: SubjectType;
  lectureHours: number;
  tutorialHours: number;
  practicalHours: number;
  hoursPerWeek: number;
  credits: number;
  internalMarks?: number;
  externalMarks?: number;
  totalMarks?: number;
  serialNumber?: number;
  isNonTeachingLoad?: boolean;
}

export interface SubjectMatrixTotals {
  count: number;
  lectureHours: number;
  tutorialHours: number;
  practicalHours: number;
  hoursPerWeek: number;
  credits: number;
}

export interface SubjectMatrixGroup {
  key: string;
  title: string;
  subtitle?: string;
  rows: SubjectMatrixRow[];
  totals: SubjectMatrixTotals;
}

export interface SubjectMatrixReport {
  collegeName: string;
  logoUrl?: string;
  title: string;
  subtitle: string;
  generatedAt: string;
  viewMode: MatrixViewMode;
  layoutMode: ExportLayoutMode;
  columns: SubjectMatrixColumnDef[];
  includeTotals: boolean;
  groups: SubjectMatrixGroup[];
  grandTotals: SubjectMatrixTotals;
}

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
export const romanYear = (y: number) => (y >= 1 && y < ROMAN.length ? `${ROMAN[y]} Year` : `Year ${y}`);
/** "II-I": year and the semester's position in it, in Roman numerals (the stored semester may run across the course or within the year). */
export const romanYearSemLabel = (year: number, semester: number) => semLabel(semester, year) || `Sem ${semester}`;

export function formatCategory(row: Pick<SubjectMatrixRow, "category" | "customCategory" | "categoryName">): string {
  return row.categoryName || categoryLabel(row.category, row.customCategory) || "-";
}

export function formatType(type: SubjectType): string {
  return SUBJECT_TYPE_LABELS[type] ?? type;
}

export function formatMarks(row: Pick<SubjectMatrixRow, "internalMarks" | "externalMarks" | "totalMarks">): string {
  if (row.internalMarks == null && row.externalMarks == null && row.totalMarks == null) return "-";
  const i = row.internalMarks ?? 0;
  const e = row.externalMarks ?? 0;
  const t = row.totalMarks ?? i + e;
  return `${i}+${e}=${t}`;
}

export function computeTotals(rows: SubjectMatrixRow[]): SubjectMatrixTotals {
  return rows.reduce<SubjectMatrixTotals>(
    (acc, r) => ({
      count: acc.count + 1,
      lectureHours: acc.lectureHours + (r.lectureHours || 0),
      tutorialHours: acc.tutorialHours + (r.tutorialHours || 0),
      practicalHours: acc.practicalHours + (r.practicalHours || 0),
      hoursPerWeek: acc.hoursPerWeek + (r.hoursPerWeek || 0),
      credits: acc.credits + (r.credits || 0),
    }),
    { count: 0, lectureHours: 0, tutorialHours: 0, practicalHours: 0, hoursPerWeek: 0, credits: 0 },
  );
}

export function cellValue(row: SubjectMatrixRow, index: number, col: SubjectMatrixColumnKey): string {
  switch (col) {
    case "sno": return String(index + 1);
    case "code": return row.code;
    case "name": return row.name;
    case "shortCode": return row.shortCode || "-";
    case "department": return row.departmentName;
    case "yearSem": return romanYearSemLabel(row.year, row.semester);
    case "category": return formatCategory(row);
    case "type": return formatType(row.type);
    case "lectureHours": return String(row.lectureHours);
    case "tutorialHours": return String(row.tutorialHours);
    case "practicalHours": return String(row.practicalHours);
    case "hoursPerWeek": return String(row.hoursPerWeek);
    case "credits": return String(row.credits);
    case "marks": return formatMarks(row);
  }
}

export function totalCellValue(totals: SubjectMatrixTotals, col: SubjectMatrixColumnKey, colIndex: number): string {
  if (colIndex === 0) return "";
  if (col === "name") return `Total (${totals.count} Subject${totals.count === 1 ? "" : "s"})`;
  if (col === "lectureHours") return String(totals.lectureHours);
  if (col === "tutorialHours") return String(totals.tutorialHours);
  if (col === "practicalHours") return String(totals.practicalHours);
  if (col === "hoursPerWeek") return String(totals.hoursPerWeek);
  if (col === "credits") return String(totals.credits);
  return "";
}

export function sortMatrixRows(rows: SubjectMatrixRow[], viewMode: MatrixViewMode): SubjectMatrixRow[] {
  return [...rows].sort((a, b) => {
    if (viewMode === "dept-wise") {
      return (
        a.departmentName.localeCompare(b.departmentName) ||
        a.year - b.year ||
        a.semester - b.semester ||
        compareSubjects(a, b)
      );
    }
    return (
      a.year - b.year ||
      a.semester - b.semester ||
      a.departmentName.localeCompare(b.departmentName) ||
      compareSubjects(a, b)
    );
  });
}

/** One table's rows in its headed blocks (Theory, Practical, Co-Curricular), each numbered from 1. */
export const matrixBlocks = (rows: SubjectMatrixRow[]) => groupSubjectRows(rows, (r) => r);

export function buildSubjectMatrixReport(params: {
  collegeName: string;
  logoUrl?: string;
  courseName: string;
  regulation?: string;
  viewMode: MatrixViewMode;
  layoutMode: ExportLayoutMode;
  selectedColumns: SubjectMatrixColumnKey[];
  includeTotals: boolean;
  rows: SubjectMatrixRow[];
  generatedAt?: string;
}): SubjectMatrixReport {
  const sorted = sortMatrixRows(params.rows, params.viewMode);
  const colSet = new Set(params.selectedColumns.length ? params.selectedColumns : DEFAULT_MATRIX_COLUMNS);
  const columns = SUBJECT_MATRIX_COLUMNS.filter((c) => colSet.has(c.key));

  const groups: SubjectMatrixGroup[] = [];
  if (params.layoutMode === "consolidated") {
    groups.push({
      key: "all",
      title: params.viewMode === "dept-wise" ? "All Subjects (Department-Wise)" : "All Subjects (Year-Wise)",
      rows: sorted,
      totals: computeTotals(sorted),
    });
  } else {
    const map = new Map<string, { title: string; subtitle?: string; rows: SubjectMatrixRow[] }>();
    for (const r of sorted) {
      const key =
        params.viewMode === "dept-wise"
          ? `${r.departmentId}__${r.year}__${r.semester}`
          : `${r.year}__${r.semester}__${r.departmentId}`;
      const title =
        params.viewMode === "dept-wise"
          ? `${r.departmentName} — ${romanYearSemLabel(r.year, r.semester)}`
          : `${romanYearSemLabel(r.year, r.semester)} — ${r.departmentName}`;
      const existing = map.get(key);
      if (existing) existing.rows.push(r);
      else map.set(key, { title, rows: [r] });
    }
    for (const [key, g] of map.entries()) {
      groups.push({ key, title: g.title, subtitle: g.subtitle, rows: g.rows, totals: computeTotals(g.rows) });
    }
  }

  const regPart = params.regulation ? ` · Regulation ${params.regulation}` : "";
  const modeLabel = params.viewMode === "dept-wise" ? "Department-Wise Subject Structure" : "Year-Wise Subject Structure";

  return {
    collegeName: params.collegeName,
    logoUrl: params.logoUrl,
    title: modeLabel.toUpperCase(),
    subtitle: `${params.courseName || "All Courses"}${regPart}`,
    generatedAt: params.generatedAt ?? formatDate(new Date()),
    viewMode: params.viewMode,
    layoutMode: params.layoutMode,
    columns,
    includeTotals: params.includeTotals,
    groups,
    grandTotals: computeTotals(sorted),
  };
}
