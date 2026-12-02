// The Detained & Discontinued register (api/college/students/lifecycle/register): one row per student who is, or was,
// detained or discontinued. Pure - the route reads the students, this decides which tab each is in and what it shows.
//   TO_PLACE     detained, waiting to be placed in a junior batch (still in their section until Class-Work End, or out)
//   REPEATING    detained earlier and placed: repeating the year with a junior batch
//   DISCONTINUED left the college
//   REINSTATED   discontinued earlier and taken back

export type RegisterTab = "TO_PLACE" | "REPEATING" | "DISCONTINUED" | "REINSTATED";

export interface RegisterRow {
  id: string;
  tab: RegisterTab;
  name: string;
  rollNumber: string;
  department: string;
  courseId: string;
  course: string;
  year: number;
  section: string;
  batch: string;
  /** Where they were when detained / discontinued. */
  fromSection: string;
  fromBatch: string;
  fromDepartment: string;
  reason: string;
  /** "YYYY-MM-DD" (IST) of the event the tab is about. */
  date: string;
  /** TO_PLACE: in the section until this day (Class-Work End); "" = not known. */
  inSectionUntil: string;
  /** TO_PLACE: still sitting in their old section. */
  stillInSection: boolean;
  placedOn: string;
  reinstatedOn: string;
  /** The semester they were detained in ("" when not known). */
  detainedSemester: number | null;
  hasLogin: boolean;
  /** DISCONTINUED: fee balance still owed (all academic years), filled by the route. */
  feeBalance?: number;
}

type Raw = Record<string, unknown> & { id: string };

const ymd = (v: unknown): string => {
  const d = v instanceof Date ? v : v && typeof (v as { toDate?: () => Date }).toDate === "function" ? (v as { toDate: () => Date }).toDate() : typeof v === "string" ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
};
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function registerTabOf(s: Raw): RegisterTab | null {
  if (s.status === "DETAINED") return "TO_PLACE";
  if (s.status === "DISCONTINUED") return "DISCONTINUED";
  if (s.status === "GRADUATED") return null;
  if (s.reinstatedAt) return "REINSTATED";
  if (s.detainedPlacedAt) return "REPEATING";
  return null;
}

export function registerRow(s: Raw): RegisterRow | null {
  const tab = registerTabOf(s);
  if (!tab) return null;
  const from = (s.discontinuedFrom ?? {}) as { section?: string };
  const fromSection = tab === "DISCONTINUED" || tab === "REINSTATED" ? str(from.section) : str(s.detainedFromSection);
  return {
    id: s.id,
    tab,
    name: str(s.name),
    rollNumber: str(s.rollNumber),
    department: str(s.department),
    courseId: str(s.courseId),
    course: str(s.course),
    year: typeof s.year === "number" ? s.year : Number(s.year) || 0,
    section: str(s.section),
    batch: str(s.batch),
    fromSection,
    fromBatch: str(s.detainedFromBatch) || str(s.repeatingFromBatch),
    fromDepartment: str(s.detainedFromDepartment) || str(s.department),
    reason: tab === "DISCONTINUED" || tab === "REINSTATED" ? str(s.discontinuedReason) : str(s.detainedReason),
    date: ymd(tab === "DISCONTINUED" ? s.discontinuedAt : tab === "REINSTATED" ? s.reinstatedAt : tab === "REPEATING" ? s.detainedPlacedAt : s.detainedAt),
    inSectionUntil: str(s.detainedUntil),
    stillInSection: tab === "TO_PLACE" && !!s.section,
    placedOn: ymd(s.detainedPlacedAt),
    reinstatedOn: ymd(s.reinstatedAt),
    detainedSemester: typeof s.detainedSemester === "number" ? s.detainedSemester : null,
    hasLogin: !!s.uid,
  };
}

const TAB_ORDER: Record<RegisterTab, number> = { TO_PLACE: 0, REPEATING: 1, DISCONTINUED: 2, REINSTATED: 3 };

export function sortRegister(rows: RegisterRow[]): RegisterRow[] {
  return [...rows].sort((a, b) => TAB_ORDER[a.tab] - TAB_ORDER[b.tab] || a.department.localeCompare(b.department)
    || a.year - b.year || a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }) || a.name.localeCompare(b.name));
}
